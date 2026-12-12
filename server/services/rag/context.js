'use strict';

const { stripControlCharacters } = require('./validation');

/**
 * Normalizes a chunk's `pageNumber` according to contract:
 * positive integer >= 1 for PDFs, `null` for DOCX/TXT.
 * Never invents a page number when absent.
 *
 * @param {unknown} rawPageNumber - Raw page number from MongoDB chunk.
 * @returns {number | null} Normalized page number or null.
 */
function normalizePageNumber(rawPageNumber) {
  if (rawPageNumber === null || rawPageNumber === undefined) {
    return null;
  }
  if (typeof rawPageNumber === 'number' && Number.isInteger(rawPageNumber) && rawPageNumber >= 1) {
    return rawPageNumber;
  }
  return null;
}

/**
 * Normalizes a chunk's `sectionTitle` without fabricating non-existent sections.
 *
 * @param {unknown} rawSection - Raw sectionTitle from MongoDB chunk.
 * @returns {string} Clean section title defaulting to 'General'.
 */
function normalizeSectionTitle(rawSection) {
  if (typeof rawSection !== 'string') {
    return 'General';
  }
  const cleaned = stripControlCharacters(rawSection).replace(/\s+/g, ' ').trim();
  return cleaned || 'General';
}

/**
 * Encodes untrusted text for inclusion inside an XML-like prompt body so embedded
 * angle brackets or markup cannot close or forge structural prompt delimiters.
 *
 * @param {string} text - Untrusted text.
 * @returns {string} Encoded text safe for inclusion inside prompt tags.
 */
function encodePromptBody(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Encodes untrusted metadata for safe placement inside a double-quoted XML attribute.
 * Strips line breaks and escapes quotes, ampersands, and angle brackets.
 *
 * @param {string} value - Untrusted metadata string.
 * @returns {string} Encoded single-line attribute value.
 */
function encodePromptAttribute(value) {
  return encodePromptBody(
    stripControlCharacters(String(value)).replace(/[\r\n]+/g, ' ').trim()
  )
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Normalizes whitespace in chunk text for clean context packing while preserving meaning.
 *
 * @param {string} content - Raw chunk content.
 * @returns {string} Clean normalized content.
 */
function normalizeChunkContent(content) {
  return stripControlCharacters(content)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Normalizes a MongoDB retrieved chunk into a canonical internal shape.
 *
 * @param {object} rawChunk - Raw chunk document from MongoDB.
 * @returns {object} Normalized chunk object.
 */
function normalizeRetrievedChunk(rawChunk) {
  const documentId =
    typeof rawChunk.documentId === 'string'
      ? rawChunk.documentId.trim()
      : String(rawChunk.documentId);

  const chunkIndex =
    typeof rawChunk.chunkIndex === 'number' && Number.isInteger(rawChunk.chunkIndex)
      ? rawChunk.chunkIndex
      : null;

  const score =
    typeof rawChunk.score === 'number' &&
    Number.isFinite(rawChunk.score) &&
    rawChunk.score >= 0 &&
    rawChunk.score <= 1
      ? rawChunk.score
      : null;

  return {
    documentId,
    documentName: stripControlCharacters(rawChunk.documentName).trim(),
    documentType: rawChunk.documentType,
    category: typeof rawChunk.category === 'string' ? rawChunk.category.trim() : null,
    pageNumber: normalizePageNumber(rawChunk.pageNumber),
    sectionTitle: normalizeSectionTitle(rawChunk.sectionTitle),
    chunkIndex,
    content: normalizeChunkContent(rawChunk.content),
    score,
  };
}

/**
 * Filters, deduplicates, sorts, and bounds retrieved chunks into a clean context list.
 * Respects `minScore`, `maxChunks`, and `maxContextChars` without using any unconfirmed tokenizer.
 *
 * @param {Array<object>} rawChunks - Authorized chunks from vector search.
 * @param {object} config - Resolved RAG configuration.
 * @returns {{ selectedChunks: Array<object>, contextText: string }} Prepared context and source list.
 */
function prepareContext(rawChunks, config) {
  if (!Array.isArray(rawChunks) || rawChunks.length === 0) {
    return { selectedChunks: [], contextText: '' };
  }

  const normalized = rawChunks
    .map(normalizeRetrievedChunk)
    .filter((chunk) => chunk.content.length > 0)
    .filter((chunk) => chunk.score !== null && chunk.score >= config.minScore);

  if (normalized.length === 0) {
    return { selectedChunks: [], contextText: '' };
  }

  normalized.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.documentId !== b.documentId) {
      return a.documentId.localeCompare(b.documentId);
    }
    return (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0);
  });

  const seenKeys = new Set();
  const seenContent = new Set();
  const selectedChunks = [];
  const formattedBlocks = [];
  let totalChars = 0;

  for (const chunk of normalized) {
    if (selectedChunks.length >= config.maxChunks) {
      break;
    }

    const locationKey =
      chunk.chunkIndex !== null
        ? `${chunk.documentId}::${chunk.chunkIndex}`
        : `${chunk.documentId}::${chunk.pageNumber ?? 'null'}::${chunk.content.slice(0, 120)}`;
    const contentFingerprint = chunk.content.toLowerCase();

    if (seenKeys.has(locationKey) || seenContent.has(contentFingerprint)) {
      continue;
    }

    const sourceNumber = selectedChunks.length + 1;
    const safeContent = encodePromptBody(chunk.content);
    const pageLabel = chunk.pageNumber === null ? 'null' : String(chunk.pageNumber);
    const safeDocName = encodePromptAttribute(chunk.documentName);
    const safeDocType = encodePromptAttribute(chunk.documentType);
    const safeSection = encodePromptAttribute(chunk.sectionTitle);

    const openTag = `<source_chunk index="${sourceNumber}" documentName="${safeDocName}" documentType="${safeDocType}" pageNumber="${pageLabel}" sectionTitle="${safeSection}">`;
    const closeTag = '</source_chunk>';
    const block = [openTag, safeContent, closeTag].join('\n');

    if (
      selectedChunks.length > 0 &&
      totalChars + block.length > config.maxContextChars
    ) {
      break;
    }

    // If the very first chunk alone exceeds maxContextChars, truncate the body safely before closing tag.
    let finalBlock = block;
    if (block.length > config.maxContextChars) {
      const overhead = openTag.length + closeTag.length + 2;
      const bodyBudget = Math.max(0, config.maxContextChars - overhead);
      finalBlock = [openTag, safeContent.slice(0, bodyBudget), closeTag].join('\n');
    }

    seenKeys.add(locationKey);
    seenContent.add(contentFingerprint);
    selectedChunks.push(chunk);
    formattedBlocks.push(finalBlock);
    totalChars += finalBlock.length + 2;
  }

  return {
    selectedChunks,
    contextText: formattedBlocks.join('\n\n'),
  };
}

module.exports = {
  normalizePageNumber,
  normalizeSectionTitle,
  encodePromptBody,
  encodePromptAttribute,
  normalizeRetrievedChunk,
  prepareContext,
};
