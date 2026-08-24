export interface PixelBand {
  top: number
  bottom: number
}

export function detectTextBands(image: ImageData): PixelBand[] {
  const occupied = new Array<boolean>(image.height).fill(false)

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if ((image.data[(y * image.width + x) * 4 + 3] ?? 0) > 24) {
        occupied[y] = true
        break
      }
    }
  }

  const raw: PixelBand[] = []
  let start: number | undefined
  for (let y = 0; y <= image.height; y += 1) {
    if (occupied[y]) {
      start ??= y
    } else if (start !== undefined) {
      raw.push({ top: start, bottom: y })
      start = undefined
    }
  }

  if (raw.length < 2) return raw

  const maxSmallGap = Math.max(3, Math.round(image.height * 0.04))
  const minLineHeight = Math.max(3, Math.round(image.height * 0.12))
  const merged: PixelBand[] = []

  for (const band of raw) {
    const previous = merged.at(-1)
    if (!previous) {
      merged.push({ ...band })
      continue
    }

    const gap = band.top - previous.bottom
    const previousHeight = previous.bottom - previous.top
    const currentHeight = band.bottom - band.top
    if (gap <= maxSmallGap || previousHeight < minLineHeight || currentHeight < minLineHeight) {
      previous.bottom = band.bottom
    } else {
      merged.push({ ...band })
    }
  }

  return merged
}

export function makeOcrCanvas(image: ImageData, band: PixelBand): HTMLCanvasElement {
  const padding = 4
  const top = Math.max(0, band.top - padding)
  const bottom = Math.min(image.height, band.bottom + padding)
  const height = Math.max(1, bottom - top)
  const scale = height < 48 ? 3 : height < 80 ? 2 : 1
  const source = document.createElement('canvas')
  source.width = image.width
  source.height = height
  const sourceContext = source.getContext('2d', { willReadFrequently: true })
  if (!sourceContext) throw new Error('Canvas 2D is unavailable in this browser.')

  const monochrome = sourceContext.createImageData(image.width, height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const sourceOffset = ((top + y) * image.width + x) * 4
      const targetOffset = (y * image.width + x) * 4
      const alpha = image.data[sourceOffset + 3] ?? 0
      const value = 255 - alpha
      monochrome.data[targetOffset] = value
      monochrome.data[targetOffset + 1] = value
      monochrome.data[targetOffset + 2] = value
      monochrome.data[targetOffset + 3] = 255
    }
  }
  sourceContext.putImageData(monochrome, 0, 0)

  if (scale === 1) return source
  const scaled = document.createElement('canvas')
  scaled.width = source.width * scale
  scaled.height = source.height * scale
  const scaledContext = scaled.getContext('2d')
  if (!scaledContext) throw new Error('Canvas 2D is unavailable in this browser.')
  scaledContext.imageSmoothingEnabled = false
  scaledContext.drawImage(source, 0, 0, scaled.width, scaled.height)
  return scaled
}
