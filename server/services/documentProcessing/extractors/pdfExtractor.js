'use strict';

const fs = require('node:fs/promises');
const { DocumentProcessingError, ERROR_CODES } = require('../errors');
const { normalizeText } = require('../textNormalizer');
const { segmentTextBySection } = require('../sectionDetector');

const DEFAULT_MAX_EXTRACTED_CHARS = 10_000_000;
const DEFAULT_MAX_PDF_PAGES = 500;
const Y_LINE_TOLERANCE = 2;

/**
 * Resolves the maximum allowed PDF page count.
 * @param {number} [overrideMaxPages]
 * @returns {number}
 */
function resolveMaxPdfPages(overrideMaxPages) {
  if (overrideMaxPages !== undefined) {
    if (!Number.isInteger(overrideMaxPages) || overrideMaxPages <= 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.INVALID_FILE,
        'Invalid maximum PDF page limit configuration.'
      );
    }
    return overrideMaxPages;
  }

  const rawEnv = process.env.MAX_PDF_PAGES;
  if (rawEnv !== undefined && String(rawEnv).trim() !== '') {
    const parsed = Number(rawEnv);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return DEFAULT_MAX_PDF_PAGES;
}

/**
 * Reconstructs readable page lines from pdfjs getTextContent() items.
 *
 * @param {Array<object>} items
 * @returns {string}
 */
function reconstructPdfPageText(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '';
  }

  const lines = [];
  let currentLineParts = [];
  let lastY = null;

  const flushLine = () => {
    if (currentLineParts.length > 0) {
      lines.push(currentLineParts.join(' ').replace(/\s+/g, ' ').trim());
      currentLineParts = [];
    }
  };

  for (const item of items) {
    if (!item || typeof item.str !== 'string') {
      continue;
    }

    const currentY = Array.isArray(item.transform) ? item.transform[5] : null;
    if (lastY !== null && currentY !== null && Math.abs(currentY - lastY) > Y_LINE_TOLERANCE) {
      flushLine();
    }

    if (item.str.trim()) {
      currentLineParts.push(item.str.trim());
    }

    if (currentY !== null) {
      lastY = currentY;
    }

    if (item.hasEOL) {
      flushLine();
    }
  }

  flushLine();
  return lines.join('\n');
}

/**
 * Loads pdfjs-dist lazily so startup does not crash if dependencies are not installed yet.
 * @param {Function} [pdfjsLoader]
 * @returns {Promise<object>}
 */
async function loadPdfjs(pdfjsLoader) {
  if (typeof pdfjsLoader === 'function') {
    return pdfjsLoader();
  }

  const candidateSpecifiers = ['pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist'];
  for (const specifier of candidateSpecifiers) {
    try {
      const mod = await import(specifier);
      return mod.default || mod;
    } catch {
      // Try next candidate
    }
  }

  throw new DocumentProcessingError(
    ERROR_CODES.EXTRACTION_FAILED,
    'PDF extraction dependency (pdfjs-dist) is not installed.'
  );
}

/**
 * Extracts text page-by-page from a staged PDF file, preserving exact pageCount and 1-based pageNumber.
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {Function} [options.pdfjsLoader]
 * @param {number} [options.maxExtractedChars]
 * @param {number} [options.maxPages]
 * @returns {Promise<{ pageCount: number, segments: Array<{ text: string, pageNumber: number, section: string | null }> }>}
 */
async function extractPdf(filePath, options = {}) {
  const maxExtractedChars = options.maxExtractedChars || DEFAULT_MAX_EXTRACTED_CHARS;
  const maxPages = resolveMaxPdfPages(options.maxPages);
  const pdfjs = await loadPdfjs(options.pdfjsLoader);

  if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Invalid PDF extractor configuration.'
    );
  }

  let fileBuffer;
  try {
    fileBuffer = await fs.readFile(filePath);
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Unable to read staged PDF document.'
    );
  }

  let loadingTask;
  let pdfDoc;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fileBuffer),
      useSystemFonts: false,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0
    });
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    if (err && err.name === 'PasswordException') {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Encrypted or password-protected PDF files are not supported.'
      );
    }
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Failed to parse PDF document. The file may be corrupted or invalid.'
    );
  }

  try {
    const pageCount = Number(pdfDoc?.numPages || 0);
    if (!Number.isInteger(pageCount) || pageCount <= 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.EMPTY_DOCUMENT_TEXT,
        'PDF document contains no pages.'
      );
    }

    if (pageCount > maxPages) {
      throw new DocumentProcessingError(
        ERROR_CODES.DOCUMENT_TOO_LARGE,
        'PDF document exceeds the maximum allowed page count.'
      );
    }

    const segments = [];
    let currentSection = null;
    let totalExtractedChars = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      let page;
      try {
        page = await pdfDoc.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const rawPageText = reconstructPdfPageText(textContent?.items);
        const normalizedPageText = normalizeText(rawPageText);

        if (!normalizedPageText) {
          continue;
        }

        totalExtractedChars += normalizedPageText.length;
        if (totalExtractedChars > maxExtractedChars) {
          throw new DocumentProcessingError(
            ERROR_CODES.DOCUMENT_TOO_LARGE,
            'Extracted PDF text exceeds the maximum allowed processing size.'
          );
        }

        const pageResult = segmentTextBySection(normalizedPageText, currentSection);
        currentSection = pageResult.lastSection;

        for (const segment of pageResult.segments) {
          segments.push({
            text: segment.text,
            pageNumber,
            section: segment.section
          });
        }
      } catch (err) {
        if (err instanceof DocumentProcessingError) {
          throw err;
        }
        throw new DocumentProcessingError(
          ERROR_CODES.EXTRACTION_FAILED,
          'Failed to extract text from PDF page.'
        );
      } finally {
        if (page && typeof page.cleanup === 'function') {
          page.cleanup();
        }
      }
    }

    if (segments.length === 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.EMPTY_DOCUMENT_TEXT,
        'PDF contains no extractable text (it may be scanned or image-only).'
      );
    }

    return {
      pageCount,
      segments
    };
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === 'function') {
      await pdfDoc.destroy().catch(() => {});
    }
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

module.exports = {
  extractPdf,
  reconstructPdfPageText,
  DEFAULT_MAX_PDF_PAGES
};
