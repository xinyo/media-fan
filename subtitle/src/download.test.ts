import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSrtDownload } from './download'

describe('createSrtDownload', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps a named SRT Blob URL alive until the visible download link is discarded', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:subtitle-result')
    const revokeObjectURL = vi.fn()

    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })

    const download = createSrtDownload({
      srt: '\uFEFF1\r\n00:00:09,383 --> 00:00:18,267\r\nRecognized subtitle\r\n',
      fileName: '横滨蓝调.Yokohama.BJ.Blues.1981-SONYHD.chs&eng.srt',
    })

    expect(download.url).toBe('blob:subtitle-result')
    expect(download.fileName).toBe('横滨蓝调.Yokohama.BJ.Blues.1981-SONYHD.chs&eng.srt')

    const blob = createObjectURL.mock.calls[0]![0]
    expect(blob.type).toBe('application/x-subrip;charset=utf-8')
    expect(await blob.text()).toContain('00:00:09,383 --> 00:00:18,267')

    expect(revokeObjectURL).not.toHaveBeenCalled()
    download.dispose()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:subtitle-result')
    download.dispose()
    expect(revokeObjectURL).toHaveBeenCalledOnce()
  })
})
