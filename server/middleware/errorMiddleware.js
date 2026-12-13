const { env } = require('../config/env');

function sanitizeLogText(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, '[REDACTED_URI]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(
      /(["']?(?:password|secret|token|api[_-]?key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi,
      '$1[REDACTED]'
    );
}

/**
 * Maps known Mongoose, MongoDB, JWT, and Multer errors to safe client status codes
 * without leaking internal driver details or stack traces.
 */
function normalizeKnownError(err) {
  if (!err || typeof err !== 'object') {
    return null;
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body.',
    };
  }

  if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return {
        statusCode: 413,
        code: 'FILE_TOO_LARGE',
        message: 'Uploaded file exceeds the maximum allowed size.',
      };
    }
    if (
      err.code === 'LIMIT_FILE_COUNT' ||
      (err.code === 'LIMIT_UNEXPECTED_FILE' && (err.field === 'file' || err.field === 'files'))
    ) {
      return {
        statusCode: 400,
        code: 'TOO_MANY_FILES',
        message: 'A maximum of 10 files can be uploaded at once.',
      };
    }
    return {
      statusCode: 400,
      code: 'UPLOAD_ERROR',
      message: 'Invalid file upload request.',
    };
  }

  if (err.name === 'TokenExpiredError') {
    return {
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
      message: 'Authentication token has expired.',
    };
  }

  if (err.name === 'JsonWebTokenError' || err.name === 'NotBeforeError') {
    return {
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Invalid authentication token.',
    };
  }

  if (err.name === 'CastError') {
    return {
      statusCode: 400,
      code: 'INVALID_ID',
      message: 'Invalid resource identifier format.',
    };
  }

  if (err.name === 'ValidationError') {
    const details = Object.values(err.errors || {})
      .map((item) => (typeof item?.message === 'string' ? item.message.trim() : ''))
      .filter(Boolean)
      .join('; ');
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: details || 'Request validation failed.',
    };
  }

  if (err.code === 11000 || err?.cause?.code === 11000) {
    return {
      statusCode: 409,
      code: 'DUPLICATE_RESOURCE',
      message: 'A record with the provided unique value already exists.',
    };
  }

  return null;
}

/**
 * Handles unmatched API routes without reflecting raw URLs or query strings.
 */
function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested API route was not found.',
    },
  });
}

function isTrustedOperationalError(err) {
  return Boolean(
    err &&
      (err.isOperational === true ||
        err.name === 'RagError' ||
        err.name === 'DocumentProcessingError')
  );
}

/**
 * Resolves any error into a safe HTTP statusCode, code, and message without leaking internals.
 */
function toSafeClientError(err) {
  const normalized = normalizeKnownError(err);
  if (normalized) {
    return normalized;
  }

  const rawStatus = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
  const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const isOperational = isTrustedOperationalError(err);
  const hasSafeCode = typeof err?.code === 'string' && err.code.trim().length > 0;
  const safeOperationalMessage =
    typeof err?.message === 'string' && err.message.trim().length > 0
      ? sanitizeLogText(err.message).trim()
      : '';

  if (statusCode < 500) {
    return {
      statusCode,
      code: isOperational && hasSafeCode ? err.code.trim() : 'REQUEST_ERROR',
      message:
        isOperational && safeOperationalMessage
          ? safeOperationalMessage
          : 'Request could not be processed.',
    };
  }

  if (isOperational && (statusCode === 502 || statusCode === 503 || statusCode === 504)) {
    return {
      statusCode,
      code: hasSafeCode ? err.code.trim() : 'SERVICE_UNAVAILABLE',
      message: safeOperationalMessage || 'An upstream service error occurred.',
    };
  }

  return {
    statusCode,
    code: isOperational && hasSafeCode ? err.code.trim() : 'INTERNAL_SERVER_ERROR',
    message: 'An unexpected server error occurred.',
  };
}

/**
 * Centralized Express error handler.
 * Forces INTERNAL_SERVER_ERROR on unexpected 500s and never leaks internal driver codes,
 * stack traces, query strings, env values, or database credentials.
 */
function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const { statusCode, code, message } = toSafeClientError(err);

  if (env.NODE_ENV !== 'test') {
    const safePath = sanitizeLogText(req.path || '/');
    const safeMessage = sanitizeLogText(err?.message || 'Unknown error');
    console.error(`[API Error] ${req.method} ${safePath} -> ${statusCode} (${code}): ${safeMessage}`);
  }

  return res.status(statusCode).json({
    error: {
      code,
      message,
    },
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
  sanitizeLogText,
  toSafeClientError,
};
