import type { ConversionResult } from './converter/types'

type SrtDownloadSource = Pick<ConversionResult, 'srt' | 'fileName'>

export interface SrtDownload {
  readonly url: string
  readonly fileName: string
  dispose: () => void
}

export function createSrtDownload(result: SrtDownloadSource): SrtDownload {
  const blob = new Blob([result.srt], { type: 'application/x-subrip;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  let disposed = false

  return {
    url,
    fileName: result.fileName,
    dispose() {
      if (disposed) return
      disposed = true
      URL.revokeObjectURL(url)
    },
  }
}
