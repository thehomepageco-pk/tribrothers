/** Client-side upload guards — keep in sync with server multer limits. */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export const ALLOWED_DOC_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.txt',
  '.csv',
] as const

const ALLOWED_EXT_SET = new Set(ALLOWED_DOC_EXTENSIONS.map((e) => e.toLowerCase()))

function extensionOf(name: string) {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

export type UploadValidationResult =
  | { ok: true; files: File[] }
  | { ok: false; error: string }

/** Validate one or more files before uploading. */
export function validateUploadFiles(
  input: FileList | File[] | null | undefined,
  opts?: { maxBytes?: number; acceptExt?: readonly string[] },
): UploadValidationResult {
  const files = input ? Array.from(input as ArrayLike<File>) : []
  if (!files.length) return { ok: false, error: 'Choose at least one file to upload.' }

  const maxBytes = opts?.maxBytes ?? MAX_UPLOAD_BYTES
  const accept = opts?.acceptExt ? new Set(opts.acceptExt.map((e) => e.toLowerCase())) : ALLOWED_EXT_SET

  for (const file of files) {
    const ext = extensionOf(file.name)
    if (accept.size && (!ext || !accept.has(ext))) {
      return {
        ok: false,
        error: `“${file.name}” is not an allowed file type. Use PDF, Office, image, CSV, or text files.`,
      }
    }
    if (file.size <= 0) {
      return { ok: false, error: `“${file.name}” is empty and cannot be uploaded.` }
    }
    if (file.size > maxBytes) {
      const mb = Math.round(maxBytes / (1024 * 1024))
      return {
        ok: false,
        error: `“${file.name}” is too large. Maximum size is ${mb} MB per file.`,
      }
    }
  }

  return { ok: true, files }
}
