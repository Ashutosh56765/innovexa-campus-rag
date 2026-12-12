'use strict';

const { DocumentProcessingError, ERROR_CODES } = require('./errors');
const { countTokensStrict } = require('./tokenizerAdapter');

const TARGET_CHUNK_TOKENS = 800;
const CHUNK_OVERLAP_TOKENS = 120;
const MAX_TOKEN_CACHE_ENTRIES = 5000;

const CHUNK_CONFIG = Object.freeze({
  targetTokens: TARGET_CHUNK_TOKENS,
  overlapTokens: CHUNK_OVERLAP_TOKENS
});

/**
 * Wraps a tokenizer function with a bounded per-call memoization cache
 * so identical text fragments are never measured repeatedly.
 *
 * @param {Function} countTokensFn
 * @returns {(text: string) => Promise<number>}
 */
function createMemoizedCounter(countTokensFn) {
  const cache = new Map();

  return async (text) => {
    if (typeof text !== 'string' || text.length === 0) {
      return 0;
    }

    if (cache.has(text)) {
      return cache.get(text);
    }

    const tokens = await countTokensStrict(text, countTokensFn);
    if (cache.size >= MAX_TOKEN_CACHE_ENTRIES) {
      cache.clear();
    }
    cache.set(text, tokens);
    return tokens;
  };
}

/**
 * Splits a single oversized word/unspaced string so every piece fits within maxTokens.
 *
 * @param {string} word
 * @param {number} maxTokens
 * @param {Function} countTokensFn
 * @returns {Promise<string[]>}
 */
async function splitOversizedTokenString(word, maxTokens, countTokensFn) {
  const pieces = [];
  let start = 0;

  while (start < word.length) {
    let low = start + 1;
    let high = word.length;
    let bestEnd = start + 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const slice = word.slice(start, mid);
      const tokens = await countTokensStrict(slice, countTokensFn);
      if (tokens <= maxTokens) {
        bestEnd = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    pieces.push(word.slice(start, bestEnd));
    start = bestEnd;
  }

  return pieces;
}

/**
 * Breaks a segment into ordered units (paragraphs -> sentences -> words -> character slices)
 * ensuring every individual unit fits within maxUnitTokens.
 *
 * @param {string} text
 * @param {number} targetTokens
 * @param {number} overlapTokens
 * @param {Function} countTokensFn
 * @returns {Promise<Array<{ text: string, separatorBefore: string }>>}
 */
async function splitIntoBoundedUnits(text, targetTokens, overlapTokens, countTokensFn) {
  const units = [];
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  // Keeping individual units <= overlapTokens when possible ensures smooth overlaps.
  const softUnitCeiling = overlapTokens > 0 ? Math.min(targetTokens, overlapTokens) : targetTokens;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const paragraph = paragraphs[pIdx];
    const pSeparator = pIdx === 0 ? '' : '\n\n';
    const pTokens = await countTokensStrict(paragraph, countTokensFn);

    if (pTokens <= softUnitCeiling) {
      units.push({ text: paragraph, separatorBefore: pSeparator });
      continue;
    }

    const sentences = paragraph
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (let sIdx = 0; sIdx < sentences.length; sIdx += 1) {
      const sentence = sentences[sIdx];
      const sSeparator = sIdx === 0 ? pSeparator : ' ';
      const sTokens = await countTokensStrict(sentence, countTokensFn);

      if (sTokens <= softUnitCeiling) {
        units.push({ text: sentence, separatorBefore: sSeparator });
        continue;
      }

      const words = sentence.split(/\s+/).filter(Boolean);
      // A single word shorter than targetTokens/4 characters cannot exceed targetTokens in standard subword/word tokenizers.
      const minLengthForWordCheck = Math.max(1, Math.floor(targetTokens / 4));

      for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
        const word = words[wIdx];
        const wSeparator = wIdx === 0 ? sSeparator : ' ';

        if (word.length <= minLengthForWordCheck) {
          units.push({ text: word, separatorBefore: wSeparator });
          continue;
        }

        const wTokens = await countTokensStrict(word, countTokensFn);
        if (wTokens <= targetTokens) {
          units.push({ text: word, separatorBefore: wSeparator });
        } else {
          const pieces = await splitOversizedTokenString(word, targetTokens, countTokensFn);
          for (let k = 0; k < pieces.length; k += 1) {
            units.push({
              text: pieces[k],
              separatorBefore: k === 0 ? wSeparator : ''
            });
          }
        }
      }
    }
  }

  return units;
}

/**
 * Joins a slice of units preserving their natural separators.
 * @param {Array<{ text: string, separatorBefore: string }>} units
 * @param {number} start
 * @param {number} endInclusive
 * @returns {string}
 */
function joinUnitRange(units, start, endInclusive) {
  let out = '';
  for (let i = start; i <= endInclusive; i += 1) {
    out += i === start ? units[i].text : `${units[i].separatorBefore}${units[i].text}`;
  }
  return out.trim();
}

/**
 * Splits a single page/section segment into overlapping token-bounded text chunks.
 * Because segments never cross PDF page boundaries, chunks never cross PDF pages.
 *
 * @param {string} segmentText
 * @param {object} config
 * @param {number} config.targetTokens
 * @param {number} config.overlapTokens
 * @param {Function} config.countTokensFn
 * @returns {Promise<string[]>}
 */
async function chunkSingleSegment(segmentText, { targetTokens, overlapTokens, countTokensFn }) {
  const trimmed = typeof segmentText === 'string' ? segmentText.trim() : '';
  if (!trimmed) {
    return [];
  }

  const totalTokens = await countTokensStrict(trimmed, countTokensFn);
  if (totalTokens <= targetTokens) {
    return [trimmed];
  }

  const units = await splitIntoBoundedUnits(trimmed, targetTokens, overlapTokens, countTokensFn);
  if (units.length === 0) {
    return [];
  }

  const chunkTexts = [];
  let start = 0;

  while (start < units.length) {
    let low = start;
    let high = units.length - 1;
    let bestEnd = start;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = joinUnitRange(units, start, mid);
      const tokens = await countTokensStrict(candidate, countTokensFn);

      if (tokens <= targetTokens) {
        bestEnd = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const emitted = joinUnitRange(units, start, bestEnd);
    if (emitted) {
      chunkTexts.push(emitted);
    }

    if (bestEnd >= units.length - 1) {
      break;
    }

    if (overlapTokens <= 0 || bestEnd === start) {
      start = bestEnd + 1;
      continue;
    }

    // Find earliest index in [start + 1 .. bestEnd] whose trailing slice fits in overlapTokens.
    let oLow = start + 1;
    let oHigh = bestEnd;
    let overlapStart = bestEnd + 1;

    while (oLow <= oHigh) {
      const mid = Math.floor((oLow + oHigh) / 2);
      const overlapSlice = joinUnitRange(units, mid, bestEnd);
      const tokens = await countTokensStrict(overlapSlice, countTokensFn);

      if (tokens <= overlapTokens) {
        overlapStart = mid;
        oHigh = mid - 1;
      } else {
        oLow = mid + 1;
      }
    }

    start = overlapStart <= bestEnd ? overlapStart : bestEnd + 1;
  }

  return chunkTexts;
}

/**
 * Chunks extracted page/section segments into the agreed output chunk array.
 *
 * @param {Array<{ text: string, pageNumber: number | null, section: string | null }>} segments
 * @param {object} options
 * @param {Function} options.countTokens
 * @param {number} [options.targetTokens=800]
 * @param {number} [options.overlapTokens=120]
 * @returns {Promise<{ chunkCount: number, chunks: Array<{ text: string, chunkIndex: number, pageNumber: number | null, section: string | null }> }>}
 */
async function chunkSegments(segments, options = {}) {
  const {
    countTokens,
    targetTokens = TARGET_CHUNK_TOKENS,
    overlapTokens = CHUNK_OVERLAP_TOKENS
  } = options;

  if (typeof countTokens !== 'function') {
    throw new DocumentProcessingError(
      ERROR_CODES.TOKENIZER_UNAVAILABLE,
      'Google gemini-embedding-001 token-counting utility is not configured.'
    );
  }

  if (
    !Number.isInteger(targetTokens) ||
    targetTokens <= 0 ||
    !Number.isInteger(overlapTokens) ||
    overlapTokens < 0 ||
    overlapTokens >= targetTokens
  ) {
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Invalid chunking token configuration.'
    );
  }

  if (!Array.isArray(segments) || segments.length === 0) {
    return { chunkCount: 0, chunks: [] };
  }

  const memoizedCountTokens = createMemoizedCounter(countTokens);
  const chunks = [];

  for (const segment of segments) {
    if (!segment || typeof segment.text !== 'string' || !segment.text.trim()) {
      continue;
    }

    const pieceTexts = await chunkSingleSegment(segment.text, {
      targetTokens,
      overlapTokens,
      countTokensFn: memoizedCountTokens
    });

    for (const text of pieceTexts) {
      if (!text.trim()) {
        continue;
      }

      chunks.push({
        text,
        chunkIndex: chunks.length,
        pageNumber: segment.pageNumber ?? null,
        section: segment.section ?? null
      });
    }
  }

  return {
    chunkCount: chunks.length,
    chunks
  };
}

module.exports = {
  CHUNK_CONFIG,
  TARGET_CHUNK_TOKENS,
  CHUNK_OVERLAP_TOKENS,
  chunkSegments
};
