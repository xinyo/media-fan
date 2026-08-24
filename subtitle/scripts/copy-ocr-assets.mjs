import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const output = join(root, 'public', 'ocr')

await rm(output, { recursive: true, force: true })
await mkdir(join(output, 'lang'), { recursive: true })
await mkdir(join(output, 'core'), { recursive: true })
await mkdir(join(root, 'public', 'libbitsub'), { recursive: true })

const workerSource = join(root, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js')
await cp(workerSource, join(output, 'worker.min.js'))

const coreSource = join(root, 'node_modules', 'tesseract.js-core')
for (const name of await readdir(coreSource)) {
  if (/^tesseract-core.*\.(?:js|wasm)$/.test(name)) {
    await cp(join(coreSource, name), join(output, 'core', name))
  }
}

for (const language of ['eng', 'chi_sim', 'chi_tra', 'jpn']) {
  const packageRoot = join(root, 'node_modules', '@tesseract.js-data', language)
  const files = await readdir(packageRoot, { recursive: true })
  const trainedData = files.find((name) => name.endsWith('.traineddata.gz'))
  if (!trainedData) throw new Error(`Missing trained data for ${language}`)
  await cp(join(packageRoot, trainedData), join(output, 'lang', `${language}.traineddata.gz`))
}

await cp(
  join(root, 'node_modules', 'libbitsub', 'pkg', 'libbitsub_bg.wasm'),
  join(root, 'public', 'libbitsub', 'libbitsub_bg.wasm'),
)

console.log('Copied self-hosted OCR and PGS decoder assets to public/')
