const { env } = require('../config/env');
const { genAI } = require('../config/gemini');
const AppError = require('./AppError');

const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';

/**
 * Counts tokens for a non-empty text string using the configured Gemini embedding model.
 * Never logs API keys, document text, or request payloads.
 */
async function countTokens(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Text must be a non-empty string.');
  }

  const model = env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;

  let response;
  try {
    response = await genAI.models.countTokens({
      model,
      contents: text,
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }

    const status = err?.status ?? err?.statusCode ?? err?.cause?.status;
    if (status === 429) {
      throw new AppError(
        429,
        'GEMINI_RATE_LIMIT',
        'Token counting rate limit exceeded. Please try again later.'
      );
    }

    if (status === 401 || status === 403) {
      throw new AppError(
        502,
        'GEMINI_AUTH_ERROR',
        'Unable to authenticate with the Gemini API service.'
      );
    }

    throw new AppError(
      502,
      'GEMINI_TOKEN_COUNT_ERROR',
      'Failed to count tokens with the Gemini API.'
    );
  }

  const totalTokens = response?.totalTokens;
  if (
    typeof totalTokens !== 'number' ||
    !Number.isInteger(totalTokens) ||
    totalTokens < 0
  ) {
    throw new AppError(
      502,
      'TOKEN_COUNT_INVALID_RESPONSE',
      'Token count service returned an invalid response.'
    );
  }

  return totalTokens;
}

module.exports = {
  countTokens,
};
