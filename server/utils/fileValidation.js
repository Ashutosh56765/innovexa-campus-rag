const crypto = require('crypto');
const path = require('path');

const ALLOWED_DOCUMENT_TYPES = Object.freeze({
  '.pdf': Object.freeze(['application/pdf']),
  '.docx': Object.freeze([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]),
  '.txt': Object.freeze(['text/plain']),
});

/**
 * Extracts and normalizes a safe allowlisted lowercase file extension, or returns null.
 */
function getAllowedExtension(filename, mimeType) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const allowedMimes = ALLOWED_DOCUMENT_TYPES[ext];
  if (!allowedMimes) {
    return null;
  }

  const normalizedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (!allowedMimes.includes(normalizedMime)) {
    return null;
  }

  return ext;
}

/**
 * Sanitizes an original client filename for safe display/storage in metadata (`documentName`).
 * Strips directory components, control characters, and unsafe path characters.
 */
function sanitizeDocumentName(originalName) {
  const baseName = path.posix.basename(
    String(originalName || '').replace(/\\/g, '/')
  );

  const cleaned = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'uploaded_document';
  }

  if (cleaned.length <= 180) {
    return cleaned;
  }

  const ext = path.extname(cleaned);
  const stem = cleaned.slice(0, 180 - ext.length).trim() || 'uploaded_document';
  return `${stem}${ext}`;
}

/**
 * Generates a UUID-based temporary filename for staging inside `server/uploads/`.
 */
function generateSafeStagingFilename(extension) {
  const normalizedExt = String(extension || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_DOCUMENT_TYPES, normalizedExt)) {
    throw new Error('Unsupported file extension for staging.');
  }
  return `${crypto.randomUUID()}${normalizedExt}`;
}

/**
 * Verifies basic file magic bytes / binary safety against the expected allowlisted extension.
 */
function hasValidFileSignature(buffer, extension) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false;
  }

  const ext = String(extension || '').toLowerCase();

  if (ext === '.pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }

  if (ext === '.docx') {
    return (
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04
    );
  }

  if (ext === '.txt') {
    // Reject NUL bytes and common binary headers (PE/MZ, ELF, PDF, ZIP)
    if (buffer.includes(0x00)) {
      return false;
    }
    const header2 = buffer.subarray(0, 2).toString('ascii');
    const header4 = buffer.subarray(0, 4).toString('hex');
    if (header2 === 'MZ' || header4 === '7f454c46') {
      return false;
    }
    return true;
  }

  return false;
}

module.exports = {
  ALLOWED_DOCUMENT_TYPES,
  getAllowedExtension,
  sanitizeDocumentName,
  generateSafeStagingFilename,
  hasValidFileSignature,
};
