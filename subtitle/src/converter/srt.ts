export interface SrtCue {
  startMs: number
  endMs: number
  lines: string[]
}

export function formatTimestamp(milliseconds: number): string {
  const safe = Math.max(0, Math.round(milliseconds))
  const hours = Math.floor(safe / 3_600_000)
  const minutes = Math.floor((safe % 3_600_000) / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1_000)
  const millis = safe % 1_000

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`
}

export function buildSrt(cues: SrtCue[]): string {
  const blocks = cues.map((cue, index) => {
    const start = formatTimestamp(cue.startMs)
    const end = formatTimestamp(Math.max(cue.endMs, cue.startMs + 1))
    return `${index + 1}\r\n${start} --> ${end}\r\n${cue.lines.join('\r\n')}`
  })

  return `\uFEFF${blocks.join('\r\n\r\n')}\r\n`
}

export function outputFileName(inputName: string): string {
  return /\.sup$/i.test(inputName) ? inputName.replace(/\.sup$/i, '.srt') : `${inputName}.srt`
}
