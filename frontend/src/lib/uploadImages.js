import { API_URL } from '../config'

// Single upload pipeline shared by the Upload modal and the drag-drop-on-grid
// handler. These two paths were separate implementations and drifted: the grid
// path dropped the file timestamp, ignored the server's per-request file cap,
// and swallowed every error. Keep new upload entry points on this module.

export const ACCEPTED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'mov']
export const ACCEPTED_ATTR = ACCEPTED_EXTENSIONS.map(e => `.${e}`).join(',')
export const MAX_FILE_SIZE = 500 * 1024 * 1024

// The server binds multer as upload.array('images', 50), so anything past 50
// files in one request is rejected wholesale. Batch well under that.
export const UPLOAD_BATCH_SIZE = 5

export function isAcceptedFile(file) {
  const ext = file.name.toLowerCase().split('.').pop()
  return ACCEPTED_EXTENSIONS.includes(ext) && file.size <= MAX_FILE_SIZE
}

export function filterAcceptedFiles(files) {
  return Array.from(files).filter(isAcceptedFile)
}

/**
 * Upload files in server-safe batches.
 *
 * Returns one outcome per input file, positionally aligned with `files`:
 *   { status: 'done' | 'duplicate' | 'error', result }
 *
 * onBatchStart(offset, count) fires before a batch goes out; onBatchResult(
 * offset, outcomes) fires once it resolves. Both index into the original array.
 */
export async function uploadFilesInBatches(files, options = {}) {
  const {
    authHeaders = {},
    batchSize = UPLOAD_BATCH_SIZE,
    onBatchStart,
    onBatchResult,
  } = options

  const list = Array.from(files)
  const outcomes = new Array(list.length)

  for (let offset = 0; offset < list.length; offset += batchSize) {
    const batch = list.slice(offset, offset + batchSize)
    onBatchStart?.(offset, batch.length)

    const formData = new FormData()
    batch.forEach(file => {
      formData.append('images', file)
      // Positional pairing: the backend zips req.body.last_modified against
      // req.files by index, so append exactly one entry per file, in order.
      // Without it the row falls back to upload time and sorts to the wrong
      // place in the grid.
      formData.append('last_modified', String(file.lastModified || ''))
    })

    let batchOutcomes
    try {
      const res = await fetch(`${API_URL}/images/upload`, {
        method: 'POST',
        body: formData,
        headers: authHeaders,
      })

      let data = null
      try { data = await res.json() } catch { /* error bodies aren't always JSON */ }

      if (!res.ok) {
        const message = data?.error || `Upload failed (HTTP ${res.status})`
        batchOutcomes = batch.map(() => ({ status: 'error', result: { error: message } }))
      } else {
        batchOutcomes = batch.map((file, i) => {
          // Match by index, never by filename — two files named the same in one
          // batch would otherwise cross-assign each other's status.
          const result = data?.images?.[i]
          if (!result) return { status: 'error', result: { error: 'No result returned' } }
          if (result.duplicate) return { status: 'duplicate', result }
          if (result.error) return { status: 'error', result }
          return { status: 'done', result }
        })
      }
    } catch (err) {
      batchOutcomes = batch.map(() => ({ status: 'error', result: { error: err.message } }))
    }

    batchOutcomes.forEach((outcome, i) => { outcomes[offset + i] = outcome })
    onBatchResult?.(offset, batchOutcomes)
  }

  return outcomes
}

export function summarizeOutcomes(outcomes) {
  const counts = { uploaded: 0, duplicates: 0, failed: 0 }
  outcomes.forEach(outcome => {
    if (outcome?.status === 'done') counts.uploaded++
    else if (outcome?.status === 'duplicate') counts.duplicates++
    else counts.failed++
  })
  return counts
}
