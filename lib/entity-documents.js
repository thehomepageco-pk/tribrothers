const fs = require('fs');
const path = require('path');

/** Shared helpers for multi-document attachment fields on entities. */

function safeUnlink(uploadsDir, filename) {
  if (!filename || typeof filename !== 'string') return;
  const base = path.basename(filename);
  if (!base || base.includes('..')) return;
  const full = path.join(uploadsDir, base);
  try {
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch (_) {
    /* ignore missing / locked files */
  }
}

function normalizeDocList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((f) => typeof f === 'string' && f.trim()).map((f) => path.basename(f.trim()));
}

/**
 * Apply uploaded files + optional removals onto an existing document array.
 * @param {string[]} existing
 * @param {Express.Multer.File[]|undefined} uploaded
 * @param {string[]|string|undefined} removeList filenames to remove
 * @param {string} uploadsDir
 */
function applyDocumentUpdates(existing, uploaded, removeList, uploadsDir) {
  let docs = normalizeDocList(existing);
  const remove = Array.isArray(removeList)
    ? removeList
    : typeof removeList === 'string' && removeList
      ? (() => {
          try {
            const parsed = JSON.parse(removeList);
            return Array.isArray(parsed) ? parsed : [removeList];
          } catch {
            return removeList.split(',').map((s) => s.trim()).filter(Boolean);
          }
        })()
      : [];

  for (const name of remove) {
    const base = path.basename(String(name));
    if (!docs.includes(base)) continue;
    docs = docs.filter((d) => d !== base);
    safeUnlink(uploadsDir, base);
  }

  for (const file of uploaded || []) {
    if (file?.filename) docs.push(path.basename(file.filename));
  }

  return docs;
}

module.exports = {
  safeUnlink,
  normalizeDocList,
  applyDocumentUpdates,
};
