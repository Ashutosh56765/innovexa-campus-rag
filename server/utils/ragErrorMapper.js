const AppError = require('./AppError');

const SAFE_RAG_5XX_MESSAGES = Object.freeze({
  RAG_CONFIGURATION_ERROR: 'AI helpdesk service is not properly configured.',
  RAG_DEPENDENCY_UNAVAILABLE: 'AI helpdesk service dependencies are unavailable.',
  RAG_AUTH_ERROR: 'AI helpdesk API credentials are invalid or lack permission.',
  RAG_EMBEDDING_ERROR: 'Unable to process embeddings with the AI service.',
  RAG_RETRIEVAL_ERROR: 'Unable to retrieve relevant campus documents.',
  RAG_GENERATION_ERROR: 'Unable to generate an answer from the AI service.',
  RAG_TIMEOUT_ERROR: 'AI helpdesk request timed out. Please try again.',
});

/**
 * Maps a Member 4 RagError into a sanitized operational AppError
 * preserving client-safe 4xx/5xx status codes and error codes.
 */
function mapRagError(err) {
  if (!err || err.name !== 'RagError') {
    return err;
  }

  const rawStatus = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const code = typeof err.code === 'string' && err.code.trim() ? err.code.trim() : 'RAG_ERROR';

  if (statusCode < 500) {
    return new AppError(statusCode, code, err.message || 'Invalid helpdesk request.');
  }

  const safeMessage =
    SAFE_RAG_5XX_MESSAGES[code] || 'AI helpdesk service failed to process the request.';
  return new AppError(statusCode, code, safeMessage);
}

module.exports = {
  mapRagError,
};
