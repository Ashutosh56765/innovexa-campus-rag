'use strict';

const ERROR_CODES = Object.freeze({
  INVALID_FILE: 'INVALID_FILE',
  UNSUPPORTED_FILE_TYPE: 'UNSUPPORTED_FILE_TYPE',
  FILE_TYPE_MISMATCH: 'FILE_TYPE_MISMATCH',
  EXTRACTION_FAILED: 'EXTRACTION_FAILED',
  EMPTY_DOCUMENT_TEXT: 'EMPTY_DOCUMENT_TEXT',
  TOKENIZER_UNAVAILABLE: 'TOKENIZER_UNAVAILABLE',
  DOCUMENT_TOO_LARGE: 'DOCUMENT_TOO_LARGE'
});

const DEFAULT_STATUS_BY_CODE = Object.freeze({
  [ERROR_CODES.INVALID_FILE]: 400,
  [ERROR_CODES.UNSUPPORTED_FILE_TYPE]: 415,
  [ERROR_CODES.FILE_TYPE_MISMATCH]: 400,
  [ERROR_CODES.EXTRACTION_FAILED]: 422,
  [ERROR_CODES.EMPTY_DOCUMENT_TEXT]: 422,
  [ERROR_CODES.TOKENIZER_UNAVAILABLE]: 503,
  [ERROR_CODES.DOCUMENT_TOO_LARGE]: 413
});

/**
 * Controlled error thrown by the document processing module.
 * Messages are intentionally generic so document contents and host paths never leak.
 */
class DocumentProcessingError extends Error {
  /**
   * @param {string} code - One of ERROR_CODES.
   * @param {string} message - Safe, non-sensitive error summary.
   * @param {object} [details] - Optional non-sensitive metadata (e.g., mimeType).
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'DocumentProcessingError';
    this.code = Object.values(ERROR_CODES).includes(code)
      ? code
      : ERROR_CODES.EXTRACTION_FAILED;
    this.statusCode = details.statusCode || DEFAULT_STATUS_BY_CODE[this.code] || 500;
    this.safeDetails = { ...details };
    delete this.safeDetails.statusCode;

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, DocumentProcessingError);
    }
  }
}

module.exports = {
  ERROR_CODES,
  DocumentProcessingError
};
