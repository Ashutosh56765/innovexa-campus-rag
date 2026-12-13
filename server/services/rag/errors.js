'use strict';

/**
 * Error codes emitted by the RAG service for backend controller mapping.
 */
const RAG_ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'RAG_VALIDATION_ERROR',
  AUTHORIZATION_ERROR: 'RAG_AUTHORIZATION_ERROR',
  AUTH_ERROR: 'RAG_AUTH_ERROR',
  CONFIGURATION_ERROR: 'RAG_CONFIGURATION_ERROR',
  DEPENDENCY_UNAVAILABLE: 'RAG_DEPENDENCY_UNAVAILABLE',
  EMBEDDING_ERROR: 'RAG_EMBEDDING_ERROR',
  RETRIEVAL_ERROR: 'RAG_RETRIEVAL_ERROR',
  GENERATION_ERROR: 'RAG_GENERATION_ERROR',
  RATE_LIMIT_ERROR: 'RAG_RATE_LIMIT_ERROR',
  QUOTA_EXHAUSTED: 'RAG_QUOTA_EXHAUSTED',
  TIMEOUT_ERROR: 'RAG_TIMEOUT_ERROR',
});

const SENSITIVE_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /mongodb(?:\+srv)?:\/\/[^\s'"]+/gi,
  /(?:api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi,
];

/**
 * Redacts potential secrets or connection strings from internal error messages.
 *
 * @param {string} message - Raw error message.
 * @returns {string} Sanitized message safe for internal logging.
 */
function sanitizeErrorText(message) {
  if (typeof message !== 'string' || !message.trim()) {
    return 'Unknown internal error';
  }

  let sanitized = message;
  for (const pattern of SENSITIVE_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  return sanitized.trim();
}

/**
 * Structured internal error thrown by the RAG service.
 * Controllers can inspect `code` and `statusCode` without exposing internals.
 */
class RagError extends Error {
  /**
   * @param {string} code - Machine-readable RAG error code.
   * @param {string} message - Safe internal summary message.
   * @param {object} [options] - Optional metadata.
   * @param {number} [options.statusCode=500] - Suggested HTTP status code.
   * @param {Error} [options.cause] - Underlying error (never serialized to clients).
   */
  constructor(
    code,
    message,
    { statusCode = 500, cause, retryable = false, retryAfterMs = null } = {}
  ) {
    super(sanitizeErrorText(message));
    this.name = 'RagError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = Boolean(retryable);
    this.retryAfterMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? retryAfterMs
        : null;
    if (cause) {
      this.cause = cause;
    }
  }
}

/**
 * Extracts a provider retry delay in milliseconds from HTTP Retry-After headers,
 * Google RPC RetryInfo payloads (`"retryDelay":"37s"`), or message text (`"retry in 12.5s"`).
 *
 * @param {unknown} err - Upstream error object.
 * @returns {number | null} Parsed retry delay in milliseconds, or null.
 */
function parseRetryDelayMs(err) {
  if (!err || typeof err !== 'object') {
    return null;
  }

  if (typeof err.retryAfterMs === 'number' && Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0) {
    return Math.ceil(err.retryAfterMs);
  }

  const headerVal =
    typeof err.headers?.get === 'function'
      ? err.headers.get('retry-after')
      : err.headers?.['retry-after'] ?? err.headers?.['Retry-After'];

  if (typeof headerVal === 'string' && headerVal.trim()) {
    const trimmedHeader = headerVal.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmedHeader)) {
      return Math.ceil(Number(trimmedHeader) * 1000);
    }
    const parsedDate = Date.parse(trimmedHeader);
    if (Number.isFinite(parsedDate)) {
      const delta = parsedDate - Date.now();
      if (delta > 0) {
        return Math.ceil(delta);
      }
    }
  } else if (typeof headerVal === 'number' && Number.isFinite(headerVal) && headerVal > 0) {
    return Math.ceil(headerVal * 1000);
  }

  const rawMessage = typeof err.message === 'string' ? err.message : '';
  if (!rawMessage) {
    return null;
  }

  const retryDelayJsonMatch = rawMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryDelayJsonMatch) {
    return Math.ceil(Number(retryDelayJsonMatch[1]) * 1000);
  }

  const textMsMatch = rawMessage.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*ms/i);
  if (textMsMatch) {
    return Math.ceil(Number(textMsMatch[1]));
  }

  const textSecMatch = rawMessage.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?/i);
  if (textSecMatch) {
    return Math.ceil(Number(textSecMatch[1]) * 1000);
  }

  return null;
}

function isAuthCredentialError(rawStatus, lowerMessage) {
  if (rawStatus === 401 || rawStatus === 403) {
    return true;
  }
  return (
    lowerMessage.includes('api_key_invalid') ||
    lowerMessage.includes('api key not valid') ||
    lowerMessage.includes('invalid api key') ||
    lowerMessage.includes('permission_denied') ||
    lowerMessage.includes('unauthenticated')
  );
}

function isQuotaExhaustedMessage(lowerMessage) {
  const hasExhaustionMarker =
    lowerMessage.includes('exceeded your current quota') ||
    lowerMessage.includes('plan and billing') ||
    lowerMessage.includes('check your plan') ||
    lowerMessage.includes('billing') ||
    lowerMessage.includes('daily limit') ||
    lowerMessage.includes('limit: 0') ||
    lowerMessage.includes('"limit":0');

  if (!hasExhaustionMarker) {
    return false;
  }

  const isMinuteRateLimit =
    lowerMessage.includes('per minute') ||
    lowerMessage.includes('perminute') ||
    lowerMessage.includes('requests_per_min') ||
    lowerMessage.includes('tpm') ||
    lowerMessage.includes('rpm');

  return !isMinuteRateLimit || lowerMessage.includes('limit: 0') || lowerMessage.includes('"limit":0');
}

function isTransientTransportOrServerError(err, rawStatus, lowerMessage) {
  if (rawStatus >= 500 && rawStatus < 600) {
    return true;
  }
  const causeCode = String(err?.cause?.code || err?.code || '').toUpperCase();
  if (
    causeCode === 'ECONNRESET' ||
    causeCode === 'ETIMEDOUT' ||
    causeCode === 'EAI_AGAIN' ||
    causeCode === 'ENOTFOUND' ||
    causeCode === 'ECONNREFUSED'
  ) {
    return true;
  }
  return (
    lowerMessage.includes('fetch failed') ||
    lowerMessage.includes('unavailable') ||
    lowerMessage.includes('internal error') ||
    lowerMessage.includes('bad gateway') ||
    lowerMessage.includes('service unavailable')
  );
}

/**
 * Classifies upstream Gemini API failures into sanitized RagError instances,
 * separating temporary rate limits, exhausted quotas, invalid credentials,
 * permanent 4xx errors, timeouts, and transient 5xx/network failures.
 *
 * @param {unknown} err - Caught upstream error.
 * @param {string} stage - Either 'embedding' or 'generation'.
 * @returns {RagError} Sanitized RagError.
 */
function classifyProviderError(err, stage) {
  if (err instanceof RagError) {
    return err;
  }

  const rawStatus = Number(err?.status ?? err?.statusCode ?? err?.code);
  const rawMessage = typeof err?.message === 'string' ? err.message : '';
  const lowerMessage = rawMessage.toLowerCase();
  const retryAfterMs = parseRetryDelayMs(err);

  if (isAuthCredentialError(rawStatus, lowerMessage)) {
    return new RagError(
      RAG_ERROR_CODES.AUTH_ERROR,
      'Gemini API credentials are invalid or lack permission for this service.',
      { statusCode: 502, cause: err, retryable: false }
    );
  }

  if (
    rawStatus === 429 ||
    lowerMessage.includes('429') ||
    lowerMessage.includes('rate limit') ||
    lowerMessage.includes('too many requests') ||
    lowerMessage.includes('quota') ||
    lowerMessage.includes('resource_exhausted')
  ) {
    if (isQuotaExhaustedMessage(lowerMessage)) {
      return new RagError(
        RAG_ERROR_CODES.QUOTA_EXHAUSTED,
        'Gemini API quota has been exhausted. Please check your Gemini plan, billing, or daily quota limits before retrying.',
        { statusCode: 429, cause: err, retryable: false, retryAfterMs }
      );
    }

    const retryHint =
      retryAfterMs && retryAfterMs >= 1000
        ? ` Please wait about ${Math.ceil(retryAfterMs / 1000)}s and try again.`
        : ' Please wait a moment and try again.';

    return new RagError(
      RAG_ERROR_CODES.RATE_LIMIT_ERROR,
      `Gemini ${stage} request was temporarily rate-limited.${retryHint}`,
      { statusCode: 429, cause: err, retryable: true, retryAfterMs }
    );
  }

  if (
    err?.name === 'AbortError' ||
    lowerMessage.includes('timeout') ||
    lowerMessage.includes('timed out') ||
    lowerMessage.includes('deadline')
  ) {
    return new RagError(
      RAG_ERROR_CODES.TIMEOUT_ERROR,
      `Gemini ${stage} request timed out.`,
      { statusCode: 504, cause: err, retryable: true }
    );
  }

  const code =
    stage === 'embedding'
      ? RAG_ERROR_CODES.EMBEDDING_ERROR
      : RAG_ERROR_CODES.GENERATION_ERROR;

  if (rawStatus === 404 || lowerMessage.includes('not_found') || lowerMessage.includes('model not found')) {
    return new RagError(
      code,
      `Configured Gemini ${stage} model is unavailable or not found.`,
      { statusCode: 502, cause: err, retryable: false }
    );
  }

  if (rawStatus === 400 || lowerMessage.includes('invalid_argument')) {
    return new RagError(
      code,
      `Gemini ${stage} request was rejected as invalid.`,
      { statusCode: 502, cause: err, retryable: false }
    );
  }

  const retryable = isTransientTransportOrServerError(err, rawStatus, lowerMessage);

  return new RagError(
    code,
    retryable
      ? `Gemini ${stage} service is temporarily unavailable. Please try again.`
      : `Gemini ${stage} service failed to complete the request.`,
    { statusCode: 502, cause: err, retryable }
  );
}

module.exports = {
  RAG_ERROR_CODES,
  RagError,
  sanitizeErrorText,
  parseRetryDelayMs,
  classifyProviderError,
};
