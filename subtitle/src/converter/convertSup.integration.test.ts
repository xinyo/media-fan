import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const recognize = vi.fn(async () => ({ data: { text: 'Recognized subtitle' } }))
const terminate = vi.fn(async () => undefined)

vi.mock('tesseract.js', () => ({
  OEM: { LSTM_ONLY: 1 },
  PSM: { SINGLE_LINE: '7' },
  createWorker: vi.fn(async () => ({
    recognize,
    setParameters: vi.fn(async () => undefined),
    terminate,
  })),
}))

class TestImageData {
  readonly colorSpace = 'srgb'
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

function installCanvasEnvironment(): void {
  vi.stubGlobal('ImageData', TestImageData)
  vi.stubGlobal('window', { location: { origin: 'http://localhost:5173' } })
  vi.stubGlobal('document', {
    baseURI: 'http://localhost:5173/',
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          createImageData: (width: number, height: number) =>
            new TestImageData(new Uint8ClampedArray(width * height * 4), width, height),
          putImageData: () => undefined,
          drawImage: () => undefined,
          imageSmoothingEnabled: false,
        }),
      }
      return canvas
    },
  })
}

describe('real Yokohama SUP conversion', () => {
  beforeAll(installCanvasEnvironment)

  it('loads only the real WASM asset and converts the real PGS track to 820 visible SRT cues', async () => {
    const fixturePath = resolve('横滨蓝调.Yokohama.BJ.Blues.1981-SONYHD.chs&eng.sup')
    const fixture = await readFile(fixturePath)
    const wasm = await readFile(resolve('public/libbitsub/libbitsub_bg.wasm'))
    const expectedWasmUrl = 'http://localhost:5173/libbitsub/libbitsub_bg.wasm'
    const requestedUrls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      requestedUrls.push(url)
      if (url === expectedWasmUrl) {
        return new Response(wasm, {
          status: 200,
          headers: { 'Content-Type': 'application/wasm' },
        })
      }
      return new Response('<!doctype html><title>Vite fallback</title>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    }))

    const { convertSup } = await import('./convertSup')
    // libbitsub's old high-level entry point attempted a delayed implicit fetch
    // for a missing WASM URL. Waiting here makes that regression deterministic.
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 150))
    const file = {
      name: '横滨蓝调.Yokohama.BJ.Blues.1981-SONYHD.chs&eng.sup',
      size: fixture.byteLength,
      arrayBuffer: async () => fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength),
    } as File

    const result = await convertSup(file, { languages: ['chi_sim', 'eng'] })
    const blocks = result.srt.slice(1).trim().split('\r\n\r\n')

    expect(result.fileName).toBe('横滨蓝调.Yokohama.BJ.Blues.1981-SONYHD.chs&eng.srt')
    expect(result.cueCount).toBe(820)
    expect(blocks).toHaveLength(820)
    expect(blocks[0]).toContain('00:00:09,383 --> 00:00:18,267')
    expect(blocks.at(-1)).toContain('01:51:30,391 --> 01:51:33,644')
    expect(result.srt).toMatch(/^\uFEFF1\r\n\d{2}:\d{2}:\d{2},\d{3} --> /)
    expect(requestedUrls).toEqual([expectedWasmUrl])
  }, 60_000)
})
