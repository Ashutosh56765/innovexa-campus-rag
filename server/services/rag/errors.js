'use strict';

/**
 * Error codes emitted by the RAG service for backend controller mapping.
 */
const RAG_ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'RAG_VALIDATION_ERROR',
  AUTHORIZATION_ERROR: 'RAG_AUTHORIZATION_ERROR',
  CONFIGURATION_ERROR: 'RAG_CONFIGURATION_ERROR',
  DEPENDENCY_UNAVAILABLE: 'RAG_DEPENDENCY_UNAVAILABLE',
  EMBEDDING_ERROR: 'RAG_EMBEDDING_ERROR',
  RETRIEVAL_ERROR: 'RAG_RETRIEVAL_ERROR',
  GENERATION_ERROR: 'RAG_GENERATION_ERROR',
  RATE_LIMIT_ERROR: 'RAG_RATE_LIMIT_ERROR',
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
  constructor(code, message, { statusCode = 500, cause } = {}) {
    super(sanitizeErrorText(message));
    this.name = 'RagError';
    this.code = code;
    this.statusCode = statusCode;
    if (cause) {
      this.cause = cause;
    }
  }
}

/**
 * Classifies upstream Gemini API failures into sanitized RagError instances.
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

  if (
    rawStatus === 429 ||
    lowerMessage.includes('429') ||
    lowerMessage.includes('rate limit') ||
    lowerMessage.includes('quota') ||
    lowerMessage.includes('resource_exhausted')
  ) {
    return new RagError(
      RAG_ERROR_CODES.RATE_LIMIT_ERROR,
      `Gemini ${stage} request was rate-limited by the upstream provider.`,
      { statusCode: 429, cause: err }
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
      { statusCode: 504, cause: err }
    );
  }

  const code =
    stage === 'embedding'
      ? RAG_ERROR_CODES.EMBEDDING_ERROR
      : RAG_ERROR_CODES.GENERATION_ERROR;

  return new RagError(
    code,
    `Gemini ${stage} service failed to complete the request.`,
    { statusCode: 502, cause: err }
  );
}

module.exports = {
  RAG_ERROR_CODES,
  RagError,
  sanitizeErrorText,
  classifyProviderError,
};
