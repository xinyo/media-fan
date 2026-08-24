import './style.css'
import { convertSup, MAX_FILE_SIZE } from './converter/convertSup'
import type { ConversionProgress, OcrLanguage } from './converter/types'
import { createSrtDownload, type SrtDownload } from './download'

const languageChoices: Array<{ code: OcrLanguage; label: string }> = [
  { code: 'eng', label: 'English' },
  { code: 'chi_sim', label: '简体中文' },
  { code: 'chi_tra', label: '繁體中文' },
  { code: 'jpn', label: '日本語' },
]

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main class="shell">
    <nav class="nav" aria-label="Product">
      <a class="brand" href="./" aria-label="SUP to SRT home">
        <span class="brand-mark">S</span>
        <span>SUP<span class="brand-arrow">→</span>SRT</span>
      </a>
      <span class="privacy-pill"><span class="status-dot"></span>100% local</span>
    </nav>

    <section class="hero" aria-labelledby="page-title">
      <p class="eyebrow">Bitmap subtitles, made editable</p>
      <h1 id="page-title">Turn Blu-ray subtitles<br><em>into clean text.</em></h1>
      <p class="lede">Convert PGS <code>.sup</code> files to SubRip without uploading a single frame. Bilingual subtitles stay together, line by line.</p>
    </section>

    <section class="converter-card" aria-label="Subtitle converter">
      <div id="dropzone" class="dropzone" tabindex="0" role="button" aria-describedby="drop-help">
        <input id="file-input" type="file" accept=".sup,application/octet-stream" hidden />
        <div class="file-icon" aria-hidden="true"><span>SUP</span></div>
        <div class="drop-copy">
          <strong id="drop-title">Drop your .sup file here</strong>
          <span id="drop-help">or click to browse · up to 250 MiB</span>
        </div>
        <button id="browse-button" class="secondary-button" type="button">Choose file</button>
      </div>

      <div id="file-summary" class="file-summary" hidden>
        <div class="file-badge">SUP</div>
        <div class="file-meta"><strong id="file-name"></strong><span id="file-size"></span></div>
        <button id="remove-file" class="icon-button" type="button" aria-label="Remove selected file">×</button>
      </div>

      <fieldset class="languages">
        <legend>What languages are in the subtitles?</legend>
        <p>Select every language present. For bilingual subtitles, choose both.</p>
        <div class="language-grid">
          ${languageChoices.map(({ code, label }, index) => `
            <label class="language-option">
              <input type="checkbox" name="language" value="${code}" ${index === 0 ? 'checked' : ''} />
              <span class="checkmark" aria-hidden="true">✓</span>
              <span>${label}</span>
            </label>
          `).join('')}
        </div>
      </fieldset>

      <div id="notice" class="notice" role="alert" hidden></div>

      <div id="progress-panel" class="progress-panel" aria-live="polite" hidden>
        <div class="progress-header"><strong id="progress-message">Preparing…</strong><span id="progress-count"></span></div>
        <div class="progress-track"><div id="progress-bar" class="progress-bar"></div></div>
        <p>Keep this tab open while your browser recognizes each subtitle image.</p>
      </div>

      <div id="result-panel" class="result-panel" aria-live="polite" hidden>
        <div class="success-mark">✓</div>
        <div class="result-copy">
          <strong>Conversion complete — your SRT is ready</strong>
          <p id="result-summary"></p>
          <p class="download-help">If the automatic download did not start, use the download link.</p>
        </div>
        <a id="download-link" class="download-link" href="" download hidden>Download SRT <span>↓</span></a>
      </div>

      <div class="actions">
        <button id="convert-button" class="primary-button" type="button" disabled>Convert to SRT <span>→</span></button>
        <button id="cancel-button" class="text-button" type="button" hidden>Cancel conversion</button>
      </div>
    </section>

    <section class="trust-row" aria-label="Privacy and format details">
      <article><span>01</span><div><strong>Private by design</strong><p>Your subtitle stays in browser memory and is never sent to a server.</p></div></article>
      <article><span>02</span><div><strong>Multilingual OCR</strong><p>English, Simplified Chinese, Traditional Chinese, and Japanese can be combined.</p></div></article>
      <article><span>03</span><div><strong>Exact timing</strong><p>Original PGS cue timings are carried into the downloaded SRT.</p></div></article>
    </section>
  </main>
`

const dropzone = document.querySelector<HTMLDivElement>('#dropzone')!
const fileInput = document.querySelector<HTMLInputElement>('#file-input')!
const browseButton = document.querySelector<HTMLButtonElement>('#browse-button')!
const fileSummary = document.querySelector<HTMLDivElement>('#file-summary')!
const fileName = document.querySelector<HTMLElement>('#file-name')!
const fileSize = document.querySelector<HTMLElement>('#file-size')!
const removeFile = document.querySelector<HTMLButtonElement>('#remove-file')!
const convertButton = document.querySelector<HTMLButtonElement>('#convert-button')!
const cancelButton = document.querySelector<HTMLButtonElement>('#cancel-button')!
const downloadLink = document.querySelector<HTMLAnchorElement>('#download-link')!
const notice = document.querySelector<HTMLDivElement>('#notice')!
const progressPanel = document.querySelector<HTMLDivElement>('#progress-panel')!
const progressMessage = document.querySelector<HTMLElement>('#progress-message')!
const progressCount = document.querySelector<HTMLElement>('#progress-count')!
const progressBar = document.querySelector<HTMLDivElement>('#progress-bar')!
const resultPanel = document.querySelector<HTMLDivElement>('#result-panel')!
const resultSummary = document.querySelector<HTMLElement>('#result-summary')!
const languageInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="language"]')]

let selectedFile: File | undefined
let controller: AbortController | undefined
let activeDownload: SrtDownload | undefined

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function selectedLanguages(): OcrLanguage[] {
  return languageInputs.filter((input) => input.checked).map((input) => input.value as OcrLanguage)
}

function showNotice(message: string): void {
  notice.textContent = message
  notice.hidden = false
}

function clearNotice(): void {
  notice.hidden = true
  notice.textContent = ''
}

function clearDownload(): void {
  activeDownload?.dispose()
  activeDownload = undefined
  downloadLink.hidden = true
  downloadLink.removeAttribute('href')
  downloadLink.removeAttribute('download')
  downloadLink.removeAttribute('title')
}

function publishDownload(result: Parameters<typeof createSrtDownload>[0]): void {
  clearDownload()
  activeDownload = createSrtDownload(result)
  downloadLink.href = activeDownload.url
  downloadLink.download = activeDownload.fileName
  downloadLink.title = `Download ${activeDownload.fileName}`
  downloadLink.hidden = false
}

function validateFile(file: File): string | undefined {
  if (!/\.sup$/i.test(file.name)) return 'Please choose a file ending in .sup.'
  if (file.size === 0) return 'This file is empty.'
  if (file.size > MAX_FILE_SIZE) return 'This file is larger than the 250 MiB browser limit.'
  return undefined
}

function chooseFile(file?: File): void {
  clearNotice()
  resultPanel.hidden = true
  clearDownload()
  if (!file) {
    selectedFile = undefined
    fileSummary.hidden = true
    dropzone.hidden = false
    convertButton.disabled = true
    fileInput.value = ''
    return
  }
  const problem = validateFile(file)
  if (problem) {
    chooseFile(undefined)
    showNotice(problem)
    return
  }
  selectedFile = file
  fileName.textContent = file.name
  fileSize.textContent = formatBytes(file.size)
  fileSummary.hidden = false
  dropzone.hidden = true
  convertButton.disabled = selectedLanguages().length === 0
}

function setBusy(busy: boolean): void {
  dropzone.setAttribute('aria-disabled', String(busy))
  browseButton.disabled = busy
  removeFile.disabled = busy
  convertButton.hidden = busy
  cancelButton.hidden = !busy
  languageInputs.forEach((input) => { input.disabled = busy })
}

function updateProgress(progress: ConversionProgress): void {
  progressPanel.hidden = false
  progressMessage.textContent = progress.message
  progressCount.textContent = progress.total > 1 ? `${progress.completed} / ${progress.total}` : ''
  const percent = progress.total ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0
  progressBar.style.width = `${percent}%`
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Conversion failed unexpectedly. Try a different SUP file.'
}

async function startConversion(): Promise<void> {
  if (!selectedFile) return
  const languages = selectedLanguages()
  if (!languages.length) {
    showNotice('Select at least one OCR language.')
    return
  }

  clearNotice()
  resultPanel.hidden = true
  clearDownload()
  controller = new AbortController()
  setBusy(true)

  try {
    const result = await convertSup(selectedFile, {
      languages,
      signal: controller.signal,
      onProgress: updateProgress,
    })
    publishDownload(result)
    const seconds = Math.max(1, Math.round(result.elapsedMs / 1000))
    const warningText = result.placeholderCount
      ? ` ${result.placeholderCount} cue${result.placeholderCount === 1 ? '' : 's'} could not be recognized and received a placeholder.`
      : ' Every cue contained recognized text.'
    resultSummary.textContent = `${result.cueCount} cues · ${result.multilingualCueCount} multi-line cues · ${seconds}s.${warningText}`
    resultPanel.hidden = false
    downloadLink.click()
    downloadLink.focus({ preventScroll: true })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') showNotice('Conversion cancelled. No file was downloaded.')
    else showNotice(describeError(error))
  } finally {
    controller = undefined
    progressPanel.hidden = true
    setBusy(false)
    convertButton.hidden = false
    convertButton.disabled = !selectedFile || selectedLanguages().length === 0
  }
}

function openPicker(): void {
  if (!controller) fileInput.click()
}

dropzone.addEventListener('click', openPicker)
dropzone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    openPicker()
  }
})
browseButton.addEventListener('click', (event) => {
  event.stopPropagation()
  openPicker()
})
fileInput.addEventListener('change', () => chooseFile(fileInput.files?.[0]))
removeFile.addEventListener('click', () => chooseFile(undefined))
convertButton.addEventListener('click', () => { void startConversion() })
cancelButton.addEventListener('click', () => controller?.abort())
languageInputs.forEach((input) => input.addEventListener('change', () => {
  clearNotice()
  convertButton.disabled = !selectedFile || selectedLanguages().length === 0
}))

for (const eventName of ['dragenter', 'dragover']) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault()
    if (!controller) dropzone.classList.add('is-dragging')
  })
}
for (const eventName of ['dragleave', 'drop']) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault()
    dropzone.classList.remove('is-dragging')
  })
}
dropzone.addEventListener('drop', (event) => {
  if (!controller) chooseFile(event.dataTransfer?.files[0])
})
window.addEventListener('pagehide', clearDownload)
