import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import { PgsDecoder } from './pgsDecoder'
import { detectTextBands, makeOcrCanvas } from './rows'
import { buildSrt, outputFileName, type SrtCue } from './srt'
import type { ConversionOptions, ConversionProgress, ConversionResult } from './types'

export const MAX_FILE_SIZE = 250 * 1024 * 1024
const UNRECOGNIZED = '[Unrecognized subtitle]'

function abortError(): DOMException {
  return new DOMException('Conversion cancelled.', 'AbortError')
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function report(options: ConversionOptions, progress: ConversionProgress): void {
  options.onProgress?.(progress)
}

function cleanRecognizedText(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .trim()
}

function publicAssetUrl(path: string): string {
  return new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href
}

async function createOcrWorker(options: ConversionOptions): Promise<Worker> {
  return createWorker(options.languages, OEM.LSTM_ONLY, {
    workerPath: publicAssetUrl('ocr/worker.min.js'),
    corePath: publicAssetUrl('ocr/core/'),
    langPath: publicAssetUrl('ocr/lang/'),
    gzip: true,
    logger(message) {
      if (message.status.includes('loading') || message.status.includes('initializing')) {
        report(options, {
          phase: 'loading-models',
          completed: Math.round(message.progress * 100),
          total: 100,
          message: 'Loading OCR models locally…',
        })
      }
    },
  })
}

export async function convertSup(file: File, options: ConversionOptions): Promise<ConversionResult> {
  const started = performance.now()
  if (!/\.sup$/i.test(file.name)) throw new Error('Choose a Blu-ray PGS subtitle with a .sup extension.')
  if (file.size > MAX_FILE_SIZE) throw new Error('This file is larger than the 250 MiB browser limit.')
  if (options.languages.length === 0) throw new Error('Select at least one OCR language.')
  checkAborted(options.signal)

  let parser: PgsDecoder | undefined
  let worker: Worker | undefined
  let abortListener: (() => void) | undefined

  try {
    report(options, { phase: 'reading', completed: 0, total: 1, message: 'Reading subtitle file…' })
    const bytes = new Uint8Array(await file.arrayBuffer())
    checkAborted(options.signal)
    if (bytes[0] !== 0x50 || bytes[1] !== 0x47) throw new Error('The selected file is not a valid PGS/SUP subtitle.')

    report(options, { phase: 'parsing', completed: 0, total: 1, message: 'Decoding PGS cues…' })
    parser = await PgsDecoder.create(publicAssetUrl('libbitsub/libbitsub_bg.wasm'), bytes)
    const cueCount = parser.count
    if (cueCount === 0) throw new Error('No renderable subtitle cues were found in this file.')

    checkAborted(options.signal)
    report(options, { phase: 'loading-models', completed: 0, total: 100, message: 'Loading OCR models locally…' })
    worker = await createOcrWorker(options)
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    })

    abortListener = () => { void worker?.terminate() }
    options.signal?.addEventListener('abort', abortListener, { once: true })

    const cues: SrtCue[] = []
    let multilingualCueCount = 0
    let placeholderCount = 0
    let warningCount = 0

    for (let index = 0; index < cueCount; index += 1) {
      checkAborted(options.signal)
      report(options, {
        phase: 'ocr',
        completed: index,
        total: cueCount,
        message: `Recognizing cue ${index + 1} of ${cueCount}…`,
      })

      const cue = parser.getCue(index)
      if (!cue) {
        parser.clearCache()
        continue
      }
      const lines: string[] = []
      const bands = detectTextBands(cue.imageData)
      if (bands.length > 1) multilingualCueCount += 1

      for (const band of bands) {
        checkAborted(options.signal)
        const canvas = makeOcrCanvas(cue.imageData, band)
        const recognized = await worker.recognize(canvas)
        const text = cleanRecognizedText(recognized.data.text)
        if (text) lines.push(text)
        else warningCount += 1
        canvas.width = 1
        canvas.height = 1
      }
      if (lines.length === 0) {
        lines.push(UNRECOGNIZED)
        placeholderCount += 1
      }

      cues.push({ startMs: cue.startMs, endMs: cue.endMs, lines })
      parser.clearCache()
    }

    report(options, { phase: 'generating', completed: 1, total: 1, message: 'Building SRT download…' })
    const srt = buildSrt(cues)
    return {
      srt,
      fileName: outputFileName(file.name),
      cueCount: cues.length,
      multilingualCueCount,
      placeholderCount,
      warningCount,
      elapsedMs: performance.now() - started,
    }
  } catch (error) {
    if (options.signal?.aborted) throw abortError()
    throw error
  } finally {
    if (abortListener) options.signal?.removeEventListener('abort', abortListener)
    if (worker) await worker.terminate().catch(() => undefined)
    parser?.dispose()
  }
}
