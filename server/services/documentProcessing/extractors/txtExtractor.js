'use strict';

const fs = require('node:fs/promises');
const { DocumentProcessingError, ERROR_CODES } = require('../errors');
const { normalizeText } = require('../textNormalizer');
const { segmentTextBySection } = require('../sectionDetector');

const DEFAULT_MAX_TEXT_BYTES = 20 * 1024 * 1024; // 20 MB safety guard

/**
 * Extracts and normalizes UTF-8 text from a staged TXT file.
 * Sets pageCount and every segment's pageNumber to null per contract.
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {number} [options.maxBytes]
 * @returns {Promise<{ pageCount: null, segments: Array<{ text: string, pageNumber: null, section: string | null }> }>}
 */
async function extractTxt(filePath, options = {}) {
  const maxBytes = options.maxBytes || DEFAULT_MAX_TEXT_BYTES;

  let buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Unable to read staged text document.'
    );
  }

  if (buffer.length > maxBytes) {
    throw new DocumentProcessingError(
      ERROR_CODES.DOCUMENT_TOO_LARGE,
      'Text document exceeds the maximum allowed processing size.'
    );
  }

  if (buffer.includes(0x00)) {
    throw new DocumentProcessingError(
      ERROR_CODES.FILE_TYPE_MISMATCH,
      'Plain text file contains binary NUL bytes.'
    );
  }

  let decoded;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    decoded = decoder.decode(buffer);
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.FILE_TYPE_MISMATCH,
      'Plain text file is not valid UTF-8 encoded text.'
    );
  }

  const normalized = normalizeText(decoded);
  if (!normalized) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'Text document contains no readable content.'
    );
  }

  const { segments } = segmentTextBySection(normalized, null);
  if (segments.length === 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'Text document contains no readable content.'
    );
  }

  return {
    pageCount: null,
    segments: segments.map((segment) => ({
      text: segment.text,
      pageNumber: null,
      section: segment.section
    }))
  };
}

module.exports = {
  extractTxt
};
