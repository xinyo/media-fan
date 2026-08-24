import { describe, expect, it } from 'vitest'
import { buildSrt, formatTimestamp, outputFileName } from './srt'

describe('SRT generation', () => {
  it('formats timestamps beyond one hour and rounds milliseconds', () => {
    expect(formatTimestamp(6_690_391.4)).toBe('01:51:30,391')
    expect(formatTimestamp(-5)).toBe('00:00:00,000')
  })

  it('writes BOM, CRLF, bilingual lines, and positive durations', () => {
    const output = buildSrt([
      { startMs: 174_256, endMs: 175_257, lines: ['对不起', 'Sorry.'] },
      { startMs: 2000, endMs: 2000, lines: ['[Unrecognized subtitle]'] },
    ])

    expect(output.startsWith('\uFEFF')).toBe(true)
    expect(output).toContain('1\r\n00:02:54,256 --> 00:02:55,257\r\n对不起\r\nSorry.')
    expect(output).toContain('2\r\n00:00:02,000 --> 00:00:02,001')
    expect(output).not.toMatch(/(?<!\r)\n/)
  })

  it('replaces a case-insensitive SUP extension', () => {
    expect(outputFileName('movie.SUP')).toBe('movie.srt')
    expect(outputFileName('movie')).toBe('movie.srt')
  })
})
