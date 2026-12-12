'use strict';

const DEFAULT_SNIPPET_MAX_CHARS = 240;

/**
 * Creates a clean single-line excerpt snippet from chunk content without altering meaning.
 *
 * @param {string} content - Normalized chunk content.
 * @param {number} [maxChars=240] - Maximum snippet length.
 * @returns {string} Excerpt snippet.
 */
function createSnippet(content, maxChars = DEFAULT_SNIPPET_MAX_CHARS) {
  const singleLine = content.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxChars) {
    return singleLine;
  }

  const sliced = singleLine.slice(0, maxChars - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  const boundary = lastSpace > Math.floor(maxChars * 0.6) ? lastSpace : sliced.length;
  return `${sliced.slice(0, boundary).trimEnd()}...`;
}

/**
 * Builds verified citations strictly from MongoDB-retrieved chunks referenced by source index.
 * Preserves `pageNumber: null` for DOCX/TXT documents and deduplicates matching citations.
 *
 * @param {unknown} usedSourceIndices - Array of 1-based source indices reported by the model.
 * @param {Array<object>} selectedChunks - Prepared MongoDB chunks passed into context.
 * @returns {Array<object>} Deduplicated citation objects matching the API contract.
 */
function buildCitationsFromSources(usedSourceIndices, selectedChunks) {
  if (!Array.isArray(usedSourceIndices) || !Array.isArray(selectedChunks)) {
    return [];
  }

  const citations = [];
  const seenKeys = new Set();

  for (const rawIndex of usedSourceIndices) {
    if (!Number.isInteger(rawIndex)) {
      continue;
    }

    const zeroBasedIndex = rawIndex - 1;
    if (zeroBasedIndex < 0 || zeroBasedIndex >= selectedChunks.length) {
      continue;
    }

    const chunk = selectedChunks[zeroBasedIndex];
    if (!chunk) {
      continue;
    }

    const pageValue = chunk.pageNumber === null ? null : chunk.pageNumber;
    const dedupKey = `${chunk.documentId}::${pageValue === null ? 'null' : pageValue}::${chunk.sectionTitle}`;
    if (seenKeys.has(dedupKey)) {
      continue;
    }

    seenKeys.add(dedupKey);
    citations.push({
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      documentType: chunk.documentType,
      pageNumber: pageValue,
      sectionTitle: chunk.sectionTitle,
      snippet: createSnippet(chunk.content),
    });
  }

  return citations;
}

module.exports = {
  createSnippet,
  buildCitationsFromSources,
};
