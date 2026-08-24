export const OCR_LANGUAGES = ['eng', 'chi_sim', 'chi_tra', 'jpn'] as const

export type OcrLanguage = (typeof OCR_LANGUAGES)[number]
export type ConversionPhase = 'reading' | 'parsing' | 'loading-models' | 'ocr' | 'generating'

export interface ConversionProgress {
  phase: ConversionPhase
  completed: number
  total: number
  message: string
}

export interface ConversionOptions {
  languages: OcrLanguage[]
  signal?: AbortSignal
  onProgress?: (progress: ConversionProgress) => void
}

export interface ConversionResult {
  srt: string
  fileName: string
  cueCount: number
  multilingualCueCount: number
  placeholderCount: number
  warningCount: number
  elapsedMs: number
}
