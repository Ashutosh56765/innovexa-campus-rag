'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { DocumentProcessingError, ERROR_CODES } = require('./errors');

const DEFAULT_UPLOAD_DIR = path.resolve(process.cwd(), 'server', 'uploads');
const DEFAULT_MAX_UPLOAD_SIZE_MB = 10;
const BYTES_PER_MB = 1024 * 1024;

const MIME_TO_FORMAT = Object.freeze({
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'txt'
});

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const PDF_VERSION_MAGIC_1 = Buffer.from('%PDF-1.', 'ascii');
const PDF_VERSION_MAGIC_2 = Buffer.from('%PDF-2.', 'ascii');
const DOCX_ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // "PK\x03\x04"
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const SIGNATURE_SAMPLE_BYTES = 1024;

/**
 * Resolves the maximum permitted staged file size in bytes.
 * @param {number} [overrideMaxFileBytes]
 * @returns {number}
 */
function resolveMaxFileBytes(overrideMaxFileBytes) {
  if (overrideMaxFileBytes !== undefined) {
    if (
      typeof overrideMaxFileBytes !== 'number' ||
      !Number.isFinite(overrideMaxFileBytes) ||
      overrideMaxFileBytes <= 0
    ) {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Invalid maximum file size configuration.'
      );
    }
    return Math.floor(overrideMaxFileBytes);
  }

  const rawEnvMb = process.env.MAX_UPLOAD_SIZE_MB;
  if (rawEnvMb !== undefined && String(rawEnvMb).trim() !== '') {
    const parsedMb = Number(rawEnvMb);
    if (Number.isFinite(parsedMb) && parsedMb > 0) {
      return Math.floor(parsedMb * BYTES_PER_MB);
    }
  }

  return DEFAULT_MAX_UPLOAD_SIZE_MB * BYTES_PER_MB;
}

/**
 * Resolves the staging upload directory path.
 * @param {string} [uploadDir]
 * @returns {string}
 */
function resolveUploadDir(uploadDir) {
  const configured = uploadDir || process.env.UPLOAD_DIR || DEFAULT_UPLOAD_DIR;
  if (typeof configured !== 'string' || !configured.trim()) {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Upload staging directory is not configured.'
    );
  }
  return path.resolve(configured);
}

/**
 * Normalizes a MIME type string and maps it to a supported document format.
 * @param {string} mimeType
 * @returns {{ normalizedMimeType: string, format: 'pdf'|'docx'|'txt' }}
 */
function validateMimeType(mimeType) {
  if (typeof mimeType !== 'string' || !mimeType.trim()) {
    throw new DocumentProcessingError(
      ERROR_CODES.UNSUPPORTED_FILE_TYPE,
      'Document MIME type is required.'
    );
  }

  const normalizedMimeType = mimeType.split(';')[0].trim().toLowerCase();
  const format = MIME_TO_FORMAT[normalizedMimeType];

  if (!format) {
    throw new DocumentProcessingError(
      ERROR_CODES.UNSUPPORTED_FILE_TYPE,
      'Unsupported document MIME type. Allowed formats: PDF, DOCX, TXT.',
      { mimeType: normalizedMimeType }
    );
  }

  return { normalizedMimeType, format };
}

/**
 * Checks whether a target path stays strictly inside resolvedUploadDir.
 * @param {string} resolvedUploadDir
 * @param {string} resolvedTarget
 * @returns {boolean}
 */
function isStrictlyInsideDir(resolvedUploadDir, resolvedTarget) {
  const relative = path.relative(resolvedUploadDir, resolvedTarget);
  return Boolean(
    relative &&
    relative !== '.' &&
    !relative.startsWith('..') &&
    !path.isAbsolute(relative)
  );
}

/**
 * Validates that filePath is an existing regular staged file strictly inside uploadDir,
 * guarding against path traversal and symlink escapes (without checking size limits yet).
 *
 * @param {string} filePath
 * @param {string} [uploadDir]
 * @returns {Promise<{ safePath: string, uploadDir: string, fileSizeBytes: number }>}
 */
async function validateStagedFileLocation(filePath, uploadDir) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Invalid staged file path provided.'
    );
  }

  const resolvedDir = resolveUploadDir(uploadDir);
  const resolvedTarget = path.resolve(filePath);

  if (!isStrictlyInsideDir(resolvedDir, resolvedTarget)) {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'File path is outside the allowed upload staging directory.'
    );
  }

  if (path.basename(resolvedTarget) === '.gitkeep') {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Protected directory marker cannot be processed.'
    );
  }

  let linkStats;
  try {
    linkStats = await fs.lstat(resolvedTarget);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Staged file does not exist.'
      );
    }
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Unable to inspect staged file.'
    );
  }

  if (linkStats.isSymbolicLink()) {
    let realDir;
    let realTarget;
    try {
      [realDir, realTarget] = await Promise.all([
        fs.realpath(resolvedDir),
        fs.realpath(resolvedTarget)
      ]);
    } catch {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Unable to resolve staged file path safely.'
      );
    }

    if (!isStrictlyInsideDir(realDir, realTarget)) {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Symbolic link points outside the upload staging directory.'
      );
    }
  }

  let fileStats;
  try {
    fileStats = await fs.stat(resolvedTarget);
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Unable to inspect staged file.'
    );
  }

  if (!fileStats.isFile()) {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Staged path must reference a regular file.'
    );
  }

  // Also ensure parent directory resolution did not escape uploadDir via a symlinked subfolder
  try {
    const [realDir, realTarget] = await Promise.all([
      fs.realpath(resolvedDir),
      fs.realpath(resolvedTarget)
    ]);
    if (!isStrictlyInsideDir(realDir, realTarget)) {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Staged file resolves outside the upload staging directory.'
      );
    }
  } catch (err) {
    if (err instanceof DocumentProcessingError) {
      throw err;
    }
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Unable to verify staged file location.'
    );
  }

  return {
    safePath: resolvedTarget,
    uploadDir: resolvedDir,
    fileSizeBytes: fileStats.size
  };
}

/**
 * Enforces non-empty and maximum file-size bounds on a verified staged file.
 *
 * @param {number} fileSizeBytes
 * @param {number} [overrideMaxFileBytes]
 */
function validateStagedFileSize(fileSizeBytes, overrideMaxFileBytes) {
  const maxFileBytes = resolveMaxFileBytes(overrideMaxFileBytes);

  if (fileSizeBytes === 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'Uploaded document file is empty.'
    );
  }

  if (fileSizeBytes > maxFileBytes) {
    throw new DocumentProcessingError(
      ERROR_CODES.DOCUMENT_TOO_LARGE,
      'Uploaded document exceeds the maximum allowed file size.'
    );
  }
}

/**
 * Validates staged file location, regular-file status, and size limits.
 *
 * @param {string} filePath
 * @param {string} [uploadDir]
 * @param {object} [options]
 * @param {number} [options.maxFileBytes]
 * @returns {Promise<{ safePath: string, uploadDir: string, fileSizeBytes: number }>}
 */
async function validateStagedFilePath(filePath, uploadDir, options = {}) {
  const location = await validateStagedFileLocation(filePath, uploadDir);
  validateStagedFileSize(location.fileSizeBytes, options.maxFileBytes);
  return location;
}

/**
 * Inspects leading bytes of a staged file to verify its signature matches the declared format.
 *
 * @param {string} safePath
 * @param {'pdf'|'docx'|'txt'} format
 * @returns {Promise<void>}
 */
async function validateFileSignature(safePath, format) {
  let handle;
  let sample;
  try {
    handle = await fs.open(safePath, 'r');
    const buffer = Buffer.alloc(SIGNATURE_SAMPLE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SIGNATURE_SAMPLE_BYTES, 0);
    sample = buffer.subarray(0, bytesRead);
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Unable to read staged file header for validation.'
    );
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }

  if (!sample || sample.length === 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'Uploaded document file is empty.'
    );
  }

  if (format === 'pdf') {
    // PDF spec allows header within the first 1024 bytes.
    if (sample.indexOf(PDF_MAGIC) === -1) {
      throw new DocumentProcessingError(
        ERROR_CODES.FILE_TYPE_MISMATCH,
        'File signature does not match PDF format.'
      );
    }
    return;
  }

  if (format === 'docx') {
    if (sample.length < DOCX_ZIP_MAGIC.length || !sample.subarray(0, 4).equals(DOCX_ZIP_MAGIC)) {
      throw new DocumentProcessingError(
        ERROR_CODES.FILE_TYPE_MISMATCH,
        'File signature does not match DOCX archive format.'
      );
    }
    return;
  }

  if (format === 'txt') {
    // Strip optional UTF-8 BOM and leading ASCII whitespace before checking magic headers.
    let offset = 0;
    if (sample.length >= 3 && sample.subarray(0, 3).equals(UTF8_BOM)) {
      offset = 3;
    }
    while (offset < sample.length) {
      const byte = sample[offset];
      if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x0b || byte === 0x0c) {
        offset += 1;
      } else {
        break;
      }
    }
    const trimmedStart = sample.subarray(offset);

    // Reject obvious binary files or disguised PDFs/DOCX ZIPs (including with BOM or leading whitespace).
    if (
      sample.includes(0x00) ||
      trimmedStart.subarray(0, 5).equals(PDF_MAGIC) ||
      trimmedStart.subarray(0, 4).equals(DOCX_ZIP_MAGIC) ||
      sample.indexOf(PDF_VERSION_MAGIC_1) !== -1 ||
      sample.indexOf(PDF_VERSION_MAGIC_2) !== -1
    ) {
      throw new DocumentProcessingError(
        ERROR_CODES.FILE_TYPE_MISMATCH,
        'File content does not match plain text format.'
      );
    }
  }
}

module.exports = {
  DEFAULT_UPLOAD_DIR,
  DEFAULT_MAX_UPLOAD_SIZE_MB,
  MIME_TO_FORMAT,
  resolveUploadDir,
  resolveMaxFileBytes,
  validateMimeType,
  isStrictlyInsideDir,
  validateStagedFileLocation,
  validateStagedFileSize,
  validateStagedFilePath,
  validateFileSignature
};
