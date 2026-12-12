const rateLimit = require('express-rate-limit');

/**
 * Creates a standardized express-rate-limit middleware returning the INNOVEXA
 * `{ error: { code, message } }` payload.
 */
function createRateLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
        },
      });
    },
  });
}

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many authentication attempts. Please try again later.',
});

const uploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many document uploads. Please try again later.',
});

const chatLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: 'Too many chat requests. Please try again later.',
});

module.exports = {
  createRateLimiter,
  authLimiter,
  uploadLimiter,
  chatLimiter,
};
