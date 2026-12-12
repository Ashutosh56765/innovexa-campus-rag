'use strict';

const { DocumentProcessingError, ERROR_CODES } = require('./errors');
const {
  validateMimeType,
  validateStagedFileLocation,
  validateStagedFileSize,
  validateFileSignature
} = require('./validators');
const { cleanupTempFile } = require('./tempFileCleanup');
const { extractPdf } = require('./extractors/pdfExtractor');
const { extractDocx } = require('./extractors/docxExtractor');
const { extractTxt } = require('./extractors/txtExtractor');
const {
  configureTokenizer,
  resetTokenizer,
  resolveTokenizer
} = require('./tokenizerAdapter');
const { CHUNK_CONFIG, chunkSegments } = require('./chunker');

/**
 * Dispatches extraction to the format-specific extractor.
 * @param {'pdf'|'docx'|'txt'} format
 * @param {string} safePath
 * @param {object} options
 * @returns {Promise<{ pageCount: number | null, segments: Array<{ text: string, pageNumber: number | null, section: string | null }> }>}
 */
async function runExtractorForFormat(format, safePath, options = {}) {
  const customExtractors = options.extractors || {};

  if (format === 'pdf') {
    const fn = customExtractors.pdf || extractPdf;
    return fn(safePath, options.pdfOptions);
  }

  if (format === 'docx') {
    const fn = customExtractors.docx || extractDocx;
    return fn(safePath, options.docxOptions);
  }

  if (format === 'txt') {
    const fn = customExtractors.txt || extractTxt;
    return fn(safePath, options.txtOptions);
  }

  throw new DocumentProcessingError(
    ERROR_CODES.UNSUPPORTED_FILE_TYPE,
    'Unsupported document format.'
  );
}

/**
 * Shared staged-file validation, extraction, and try...finally cleanup runner.
 *
 * @template T
 * @param {{ filePath: string, mimeType: string }} params
 * @param {object} options
 * @param {(extracted: { pageCount: number | null, segments: Array }) => Promise<T> | T} onExtracted
 * @returns {Promise<T>}
 */
async function withExtractedDocument(params, options, onExtracted) {
  if (!params || typeof params !== 'object') {
    throw new DocumentProcessingError(
      ERROR_CODES.INVALID_FILE,
      'Document processing parameters must be provided as an object.'
    );
  }

  const { filePath, mimeType } = params;
  const shouldCleanup = options.cleanupTempFile !== false;
  let ownedPath = null;
  let stagingDir = options.uploadDir;

  try {
    const { format } = validateMimeType(mimeType);
    const location = await validateStagedFileLocation(filePath, options.uploadDir);
    ownedPath = location.safePath;
    stagingDir = location.uploadDir;

    validateStagedFileSize(location.fileSizeBytes, options.maxFileBytes);
    await validateFileSignature(ownedPath, format);

    const extracted = await runExtractorForFormat(format, ownedPath, options);
    if (!extracted || !Array.isArray(extracted.segments) || extracted.segments.length === 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.EMPTY_DOCUMENT_TEXT,
        'Document contains no readable text.'
      );
    }

    return await onExtracted(extracted);
  } finally {
    if (shouldCleanup && ownedPath) {
      await cleanupTempFile(ownedPath, stagingDir);
    }
  }
}

/**
 * Validates, extracts, normalizes, and detects sections for a staged document,
 * cleaning up the temporary file on completion or failure.
 *
 * @param {{ filePath: string, mimeType: string }} params
 * @param {object} [options]
 * @returns {Promise<{ pageCount: number | null, segments: Array<{ text: string, pageNumber: number | null, section: string | null }> }>}
 */
async function extractDocument(params, options = {}) {
  return withExtractedDocument(params, options, (extracted) => ({
    pageCount: extracted.pageCount ?? null,
    segments: extracted.segments
  }));
}

/**
 * Public Document Processing service entry point.
 * Validates the staged file, extracts and normalizes text with page/section metadata,
 * chunks text into 800-token chunks with 120-token overlap using the configured
 * Google gemini-embedding-001 tokenizer, and guarantees temporary file cleanup via try...finally.
 *
 * @param {{ filePath: string, mimeType: string }} params
 * @param {object} [options]
 * @returns {Promise<{ pageCount: number | null, chunkCount: number, chunks: Array<{ text: string, chunkIndex: number, pageNumber: number | null, section: string | null }> }>}
 */
async function processDocument(params, options = {}) {
  return withExtractedDocument(params, options, async (extracted) => {
    const countTokens = resolveTokenizer(options.countTokens);
    const { chunkCount, chunks } = await chunkSegments(extracted.segments, {
      countTokens,
      targetTokens: CHUNK_CONFIG.targetTokens,
      overlapTokens: CHUNK_CONFIG.overlapTokens
    });

    if (chunkCount === 0 || chunks.length === 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.EMPTY_DOCUMENT_TEXT,
        'Document produced no non-empty chunks.'
      );
    }

    return {
      pageCount: extracted.pageCount ?? null,
      chunkCount,
      chunks
    };
  });
}

module.exports = {
  processDocument,
  extractDocument,
  configureTokenizer,
  resetTokenizer,
  CHUNK_CONFIG,
  ERROR_CODES,
  DocumentProcessingError
};
