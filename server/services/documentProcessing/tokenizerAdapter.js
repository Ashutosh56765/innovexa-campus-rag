'use strict';

const { DocumentProcessingError, ERROR_CODES } = require('./errors');

/**
 * Isolated adapter for Google's token-counting mechanism compatible with `gemini-embedding-001`.
 *
 * Integration Note for Member 2:
 * No shared token-counting utility currently exists in `server/utils/`.
 * Once Member 2 adds the shared Google Gemini `countTokens` helper, wire it at
 * startup using `configureTokenizer(sharedCountTokensFn)` (or pass `countTokens`
 * via `options` in tests) without changing `processDocument({ filePath, mimeType })`.
 */

let configuredCountTokens = null;

/**
 * Registers the shared Google token-counting function for gemini-embedding-001.
 *
 * @param {(text: string) => Promise<number> | number} countTokensFn
 */
function configureTokenizer(countTokensFn) {
  if (typeof countTokensFn !== 'function') {
    throw new DocumentProcessingError(
      ERROR_CODES.TOKENIZER_UNAVAILABLE,
      'Tokenizer adapter must be a function returning token count.'
    );
  }
  configuredCountTokens = countTokensFn;
}

/**
 * Clears the registered tokenizer (intended for test isolation).
 */
function resetTokenizer() {
  configuredCountTokens = null;
}

/**
 * Resolves an active tokenizer function or fails explicitly with TOKENIZER_UNAVAILABLE.
 * Never falls back to character-count or approximate estimates.
 *
 * @param {Function} [overrideCountTokens]
 * @returns {(text: string) => Promise<number> | number}
 */
function resolveTokenizer(overrideCountTokens) {
  const candidate =
    typeof overrideCountTokens === 'function' ? overrideCountTokens : configuredCountTokens;

  if (typeof candidate !== 'function') {
    throw new DocumentProcessingError(
      ERROR_CODES.TOKENIZER_UNAVAILABLE,
      'Google gemini-embedding-001 token-counting utility is not configured.'
    );
  }

  return candidate;
}

/**
 * Executes the resolved tokenizer and validates its output.
 *
 * @param {string} text
 * @param {Function} countTokensFn
 * @returns {Promise<number>}
 */
async function countTokensStrict(text, countTokensFn) {
  if (typeof text !== 'string' || text.length === 0) {
    return 0;
  }

  let count;
  try {
    count = await countTokensFn(text);
  } catch (err) {
    if (err instanceof DocumentProcessingError) {
      throw err;
    }
    throw new DocumentProcessingError(
      ERROR_CODES.TOKENIZER_UNAVAILABLE,
      'Token-counting utility failed while measuring document text.'
    );
  }

  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    throw new DocumentProcessingError(
      ERROR_CODES.TOKENIZER_UNAVAILABLE,
      'Token-counting utility returned an invalid token count.'
    );
  }

  return Math.ceil(count);
}

module.exports = {
  configureTokenizer,
  resetTokenizer,
  resolveTokenizer,
  countTokensStrict
};
