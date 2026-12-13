const crypto = require('node:crypto');
const { env } = require('../config/env');
const { genAI } = require('../config/gemini');
const AppError = require('./AppError');

const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
const DEFAULT_TOKEN_COUNT_TIMEOUT_MS = 15000;
const MAX_TOKEN_CACHE_ENTRIES = 1000;
const TOKEN_CACHE_TTL_MS = 15 * 60 * 1000;
const tokenCountCache = new Map();

function isAuthError(status, message) {
  if (status === 401 || status === 403) {
    return true;
  }
  const lower = String(message || '').toLowerCase();
  return (
    status === 400 &&
    (lower.includes('api key') ||
      lower.includes('api_key_invalid') ||
      lower.includes('permission') ||
      lower.includes('unauthorized'))
  );
}

function isRateLimitError(status, message) {
  if (status === 429) {
    return true;
  }
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted')
  );
}

function isTimeoutError(err, message) {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return true;
  }
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('deadline')
  );
}

async function countTokensSingleAttempt(client, model, text, timeoutMs) {
  const controller = new AbortController();
  let timerId;

  const requestPromise = Promise.resolve().then(() =>
    client.models.countTokens({
      model,
      contents: text,
      config: { abortSignal: controller.signal },
    })
  );
  requestPromise.catch(() => {});

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const timeoutErr = new AppError(
        504,
        'GEMINI_TIMEOUT_ERROR',
        'Token counting request timed out.'
      );
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([requestPromise, timeoutPromise]);
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Counts tokens for a non-empty text string using the configured Gemini embedding model.
 * Uses bounded caching and bounded retry with jitter on transient 429/5xx responses.
 * Enforces a bounded request timeout and never logs API keys, document text, or payloads.
 */
async function countTokens(text, options = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Text must be a non-empty string.');
  }

  const model = env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;
  const timeoutMs =
    Number.isInteger(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TOKEN_COUNT_TIMEOUT_MS;
  const client = options.client || genAI;
  const useCache = !options.client && options.useCache !== false;
  const maxRetries =
    Number.isInteger(options.maxRetries) && options.maxRetries >= 0
      ? Math.min(options.maxRetries, 2)
      : options.client
        ? 0
        : 1;

  const cacheKey = useCache
    ? crypto.createHash('sha256').update(`${model}::${text}`).digest('hex')
    : '';
  if (useCache) {
    const cached = tokenCountCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) {
      return cached.totalTokens;
    }
    if (cached) {
      tokenCountCache.delete(cacheKey);
    }
  }

  let response;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      response = await countTokensSingleAttempt(client, model, text, timeoutMs);
      break;
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }

      const status = Number(err?.status ?? err?.statusCode ?? err?.cause?.status);
      const rawMessage = typeof err?.message === 'string' ? err.message : '';

      if (isTimeoutError(err, rawMessage)) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, Math.round(400 * (0.5 + Math.random() * 0.5))));
          continue;
        }
        throw new AppError(504, 'GEMINI_TIMEOUT_ERROR', 'Token counting request timed out.');
      }

      if (isRateLimitError(status, rawMessage)) {
        if (attempt < maxRetries && !rawMessage.toLowerCase().includes('exceeded your current quota')) {
          const delayMs = Math.round((600 * 2 ** attempt) * (0.5 + Math.random() * 0.5));
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw new AppError(
          429,
          'GEMINI_RATE_LIMIT',
          'Token counting rate limit exceeded. Please try again later.'
        );
      }

      if (isAuthError(status, rawMessage)) {
        throw new AppError(
          502,
          'GEMINI_AUTH_ERROR',
          'Unable to authenticate with the Gemini API service.'
        );
      }

      if (status === 404) {
        throw new AppError(
          502,
          'GEMINI_MODEL_UNAVAILABLE',
          'Configured Gemini model for token counting is unavailable.'
        );
      }

      if (status >= 500 && status < 600 && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, Math.round(400 * (0.5 + Math.random() * 0.5))));
        continue;
      }

      throw new AppError(
        502,
        'GEMINI_TOKEN_COUNT_ERROR',
        'Failed to count tokens with the Gemini API.'
      );
    }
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

  if (useCache) {
    if (tokenCountCache.size >= MAX_TOKEN_CACHE_ENTRIES) {
      const oldest = tokenCountCache.keys().next().value;
      if (oldest !== undefined) tokenCountCache.delete(oldest);
    }
    tokenCountCache.set(cacheKey, { totalTokens, expiresAt: Date.now() + TOKEN_CACHE_TTL_MS });
  }

  return totalTokens;
}

module.exports = {
  countTokens,
  DEFAULT_TOKEN_COUNT_TIMEOUT_MS,
};
