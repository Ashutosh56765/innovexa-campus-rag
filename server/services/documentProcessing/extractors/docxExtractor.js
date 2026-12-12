'use strict';

const { DocumentProcessingError, ERROR_CODES } = require('../errors');
const { normalizeText } = require('../textNormalizer');
const { groupBlocksBySection } = require('../sectionDetector');
const { inspectDocxZipMetadata } = require('./zipInspector');

const DEFAULT_MAX_EXTRACTED_CHARS = 10_000_000;

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
});

/**
 * Decodes common HTML character entities safely.
 * @param {string} input
 * @returns {string}
 */
function decodeHtmlEntities(input) {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const codePoint = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return '';
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/**
 * Extracts structured heading and paragraph blocks from mammoth HTML without executing scripts.
 * Walks HTML tags sequentially so nested elements (e.g., <td><p>A</p><p>B</p></td> or
 * <li><p>One</p><p>Two</p></li>) preserve paragraph/cell boundaries without concatenating text.
 *
 * @param {string} html
 * @returns {Array<{ type: 'heading'|'paragraph'|'break', text: string, allowHeuristicHeading?: boolean }>}
 */
function parseMammothHtmlToBlocks(html) {
  if (typeof html !== 'string' || !html.trim()) {
    return [];
  }

  // Strip any script/style tags defensively before walking elements.
  const sanitizedHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const blocks = [];
  const tokenRegex = /<(\/?)([a-zA-Z0-9]+)\b[^>]*>|([^<]+)/g;

  let activeHeadingTag = null;
  let headingBuffer = '';
  let paragraphBuffer = '';

  const flushParagraph = (allowHeuristicHeading = true) => {
    const cleaned = normalizeText(decodeHtmlEntities(paragraphBuffer));
    paragraphBuffer = '';
    if (cleaned) {
      blocks.push({
        type: 'paragraph',
        text: cleaned,
        allowHeuristicHeading
      });
      blocks.push({ type: 'break', text: '' });
    }
  };

  const flushHeading = () => {
    const cleaned = normalizeText(decodeHtmlEntities(headingBuffer));
    headingBuffer = '';
    activeHeadingTag = null;
    if (cleaned) {
      blocks.push({ type: 'heading', text: cleaned });
    }
  };

  let token;
  while ((token = tokenRegex.exec(sanitizedHtml)) !== null) {
    const isClosing = token[1] === '/';
    const tagName = token[2] ? token[2].toLowerCase() : null;
    const textChunk = token[3];

    if (textChunk !== undefined) {
      if (activeHeadingTag) {
        headingBuffer += textChunk;
      } else {
        paragraphBuffer += textChunk;
      }
      continue;
    }

    if (!tagName) {
      continue;
    }

    if (/^h[1-6]$/.test(tagName)) {
      if (!isClosing) {
        flushParagraph(true);
        if (activeHeadingTag) {
          flushHeading();
        }
        activeHeadingTag = tagName;
      } else if (activeHeadingTag === tagName) {
        flushHeading();
      }
      continue;
    }

    if (tagName === 'br') {
      if (activeHeadingTag) {
        headingBuffer += ' ';
      } else {
        paragraphBuffer += '\n';
      }
      continue;
    }

    if (tagName === 'p' || tagName === 'div' || tagName === 'blockquote' || tagName === 'pre') {
      if (isClosing) {
        flushParagraph(tagName === 'p');
      } else if (paragraphBuffer.trim()) {
        flushParagraph(true);
      }
      continue;
    }

    if (tagName === 'li' || tagName === 'tr') {
      if (isClosing) {
        flushParagraph(false);
      } else if (paragraphBuffer.trim()) {
        flushParagraph(false);
      }
      continue;
    }

    if (tagName === 'td' || tagName === 'th') {
      if (isClosing) {
        if (paragraphBuffer && !/[\s\n]$/.test(paragraphBuffer)) {
          paragraphBuffer += ' ';
        }
      } else if (paragraphBuffer && !/[\s\n]$/.test(paragraphBuffer)) {
        paragraphBuffer += ' ';
      }
    }
  }

  if (activeHeadingTag) {
    flushHeading();
  }
  flushParagraph(true);

  while (blocks.length > 0 && blocks[blocks.length - 1].type === 'break') {
    blocks.pop();
  }

  return blocks;
}

/**
 * Loads mammoth lazily so the module does not crash at startup if dependencies are not installed yet.
 * @param {Function} [mammothLoader]
 * @returns {Promise<object>}
 */
async function loadMammoth(mammothLoader) {
  if (typeof mammothLoader === 'function') {
    return mammothLoader();
  }

  try {
    return require('mammoth');
  } catch (cjsErr) {
    if (cjsErr && cjsErr.code !== 'MODULE_NOT_FOUND') {
      throw cjsErr;
    }
  }

  try {
    const imported = await import('mammoth');
    return imported.default || imported;
  } catch {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'DOCX extraction dependency (mammoth) is not installed.'
    );
  }
}

/**
 * Extracts normalized text and heading metadata from a staged DOCX file.
 * Sets pageCount and every segment's pageNumber to null per contract.
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {Function} [options.mammothLoader]
 * @param {number} [options.maxExtractedChars]
 * @param {number} [options.maxUncompressedBytes]
 * @param {number} [options.maxEntryUncompressedBytes]
 * @param {number} [options.maxEntries]
 * @param {number} [options.maxCompressionRatio]
 * @returns {Promise<{ pageCount: null, segments: Array<{ text: string, pageNumber: null, section: string | null }> }>}
 */
async function extractDocx(filePath, options = {}) {
  const maxExtractedChars = options.maxExtractedChars || DEFAULT_MAX_EXTRACTED_CHARS;

  // Inspect ZIP central directory metadata BEFORE invoking Mammoth to block ZIP bombs.
  await inspectDocxZipMetadata(filePath, {
    maxUncompressedBytes: options.maxUncompressedBytes,
    maxEntryUncompressedBytes: options.maxEntryUncompressedBytes,
    maxEntries: options.maxEntries,
    maxCompressionRatio: options.maxCompressionRatio
  });

  const mammoth = await loadMammoth(options.mammothLoader);

  if (!mammoth || typeof mammoth.convertToHtml !== 'function') {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Invalid DOCX extractor configuration.'
    );
  }

  let result;
  try {
    result = await mammoth.convertToHtml({ path: filePath });
  } catch (err) {
    if (err instanceof DocumentProcessingError) {
      throw err;
    }
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Failed to parse DOCX document. The file may be corrupted or invalid.'
    );
  }

  const rawHtml = typeof result?.value === 'string' ? result.value : '';
  if (rawHtml.length > maxExtractedChars * 2) {
    throw new DocumentProcessingError(
      ERROR_CODES.DOCUMENT_TOO_LARGE,
      'Extracted DOCX content exceeds the maximum allowed size.'
    );
  }

  const blocks = parseMammothHtmlToBlocks(rawHtml);
  const totalChars = blocks.reduce((sum, b) => sum + b.text.length, 0);

  if (totalChars > maxExtractedChars) {
    throw new DocumentProcessingError(
      ERROR_CODES.DOCUMENT_TOO_LARGE,
      'Extracted DOCX content exceeds the maximum allowed size.'
    );
  }

  if (blocks.length === 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'DOCX document contains no readable text.'
    );
  }

  const { segments } = groupBlocksBySection(blocks, null);
  if (segments.length === 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.EMPTY_DOCUMENT_TEXT,
      'DOCX document contains no readable text.'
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
  extractDocx,
  parseMammothHtmlToBlocks
};
