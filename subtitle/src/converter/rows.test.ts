import { describe, expect, it } from 'vitest'
import { detectTextBands } from './rows'

function imageWithRows(width: number, height: number, rows: Array<[number, number]>): ImageData {
  const data = new Uint8ClampedArray(width * height * 4)
  for (const [top, bottom] of rows) {
    for (let y = top; y < bottom; y += 1) {
      for (let x = 1; x < width - 1; x += 1) data[(y * width + x) * 4 + 3] = 255
    }
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}

describe('subtitle row detection', () => {
  it('keeps bilingual rows in top-to-bottom order', () => {
    const image = imageWithRows(40, 100, [[8, 38], [58, 90]])
    expect(detectTextBands(image)).toEqual([{ top: 8, bottom: 38 }, { top: 58, bottom: 90 }])
  })

  it('merges small gaps within one line', () => {
    const image = imageWithRows(40, 100, [[10, 28], [31, 48]])
    expect(detectTextBands(image)).toEqual([{ top: 10, bottom: 48 }])
  })

  it('returns no rows for a transparent logo/clear cue', () => {
    expect(detectTextBands(imageWithRows(20, 20, []))).toEqual([])
  })
})
