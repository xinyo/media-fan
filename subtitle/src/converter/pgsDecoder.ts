import initLibbitsub, { PgsParser as WasmPgsParser } from 'libbitsub/pkg'

export interface DecodedPgsCue {
  startMs: number
  endMs: number
  imageData: ImageData
}

async function loadDecoderWasm(url: string): Promise<void> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load the PGS decoder (${response.status}).`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('The PGS decoder URL returned HTML instead of WebAssembly. Check the static asset deployment.')
  }
  await initLibbitsub({ module_or_path: bytes })
}

function renderCue(parser: WasmPgsParser, rawIndex: number): ImageData | undefined {
  const frame = parser.renderAtIndex(rawIndex)
  if (!frame) return undefined

  const elements: Array<{ rgba: Uint8Array; width: number; height: number; x: number; y: number }> = []
  try {
    for (let index = 0; index < frame.compositionCount; index += 1) {
      const composition = frame.getComposition(index)
      if (!composition) continue
      try {
        const width = composition.width
        const height = composition.height
        const rgba = new Uint8Array(composition.getRgba())
        if (width > 0 && height > 0 && rgba.length === width * height * 4) {
          elements.push({ rgba, width, height, x: composition.x, y: composition.y })
        }
      } finally {
        composition.free()
      }
    }
  } finally {
    frame.free()
  }

  if (elements.length === 0) return undefined
  const left = Math.min(...elements.map((element) => element.x))
  const top = Math.min(...elements.map((element) => element.y))
  const right = Math.max(...elements.map((element) => element.x + element.width))
  const bottom = Math.max(...elements.map((element) => element.y + element.height))
  const width = right - left
  const height = bottom - top
  if (width <= 0 || height <= 0) return undefined

  // OCR preprocessing only consumes alpha. Combining masks here avoids retaining
  // full-screen RGBA frames while still handling overlapping PGS compositions.
  const alpha = new Uint8ClampedArray(width * height)
  for (const element of elements) {
    const offsetX = element.x - left
    const offsetY = element.y - top
    for (let y = 0; y < element.height; y += 1) {
      for (let x = 0; x < element.width; x += 1) {
        const sourceAlpha = element.rgba[(y * element.width + x) * 4 + 3] ?? 0
        if (sourceAlpha === 0) continue
        const target = (offsetY + y) * width + offsetX + x
        const existing = alpha[target] ?? 0
        alpha[target] = Math.round(sourceAlpha + existing * (1 - sourceAlpha / 255))
      }
    }
  }

  let visibleLeft = width
  let visibleTop = height
  let visibleRight = -1
  let visibleBottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((alpha[y * width + x] ?? 0) === 0) continue
      visibleLeft = Math.min(visibleLeft, x)
      visibleTop = Math.min(visibleTop, y)
      visibleRight = Math.max(visibleRight, x)
      visibleBottom = Math.max(visibleBottom, y)
    }
  }
  if (visibleRight < visibleLeft || visibleBottom < visibleTop) return undefined

  const croppedWidth = visibleRight - visibleLeft + 1
  const croppedHeight = visibleBottom - visibleTop + 1
  const pixels = new Uint8ClampedArray(croppedWidth * croppedHeight * 4)
  for (let y = 0; y < croppedHeight; y += 1) {
    for (let x = 0; x < croppedWidth; x += 1) {
      const sourceAlpha = alpha[(visibleTop + y) * width + visibleLeft + x] ?? 0
      const target = (y * croppedWidth + x) * 4
      pixels[target] = 255
      pixels[target + 1] = 255
      pixels[target + 2] = 255
      pixels[target + 3] = sourceAlpha
    }
  }
  return new ImageData(pixels, croppedWidth, croppedHeight)
}

export class PgsDecoder {
  readonly #parser: WasmPgsParser
  readonly #contentIndexes: number[]

  private constructor(parser: WasmPgsParser, contentIndexes: number[]) {
    this.#parser = parser
    this.#contentIndexes = contentIndexes
  }

  static async create(wasmUrl: string, bytes: Uint8Array): Promise<PgsDecoder> {
    await loadDecoderWasm(wasmUrl)
    const parser = new WasmPgsParser()
    try {
      const rawCount = parser.parse(bytes)
      const contentIndexes: number[] = []
      for (let index = 0; index < rawCount; index += 1) {
        if (parser.getCueCompositionCount(index) > 0) contentIndexes.push(index)
      }
      return new PgsDecoder(parser, contentIndexes)
    } catch (error) {
      parser.free()
      throw error
    }
  }

  get count(): number {
    return this.#contentIndexes.length
  }

  getCue(index: number): DecodedPgsCue | undefined {
    const rawIndex = this.#contentIndexes[index]
    if (rawIndex === undefined) return undefined
    const imageData = renderCue(this.#parser, rawIndex)
    if (!imageData) return undefined
    return {
      startMs: this.#parser.getCueStartTime(rawIndex),
      endMs: this.#parser.getCueEndTime(rawIndex),
      imageData,
    }
  }

  clearCache(): void {
    this.#parser.clearCache()
  }

  dispose(): void {
    this.#parser.free()
  }
}
