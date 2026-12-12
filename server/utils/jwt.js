const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const AppError = require('../utils/AppError');

const JWT_ALGORITHM = 'HS256';

function getJwtSecret() {
  if (!env.JWT_SECRET || String(env.JWT_SECRET).trim().length < 32) {
    throw new AppError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Authentication service is not configured.'
    );
  }
  return env.JWT_SECRET;
}

/**
 * Signs an access JWT containing minimal identity claims (`sub` and `role`).
 */
function signAccessToken(user) {
  const userId = user?._id ? String(user._id) : user?.id ? String(user.id) : '';
  const role = typeof user?.role === 'string' ? user.role.trim() : '';

  if (!userId || !role) {
    throw new AppError(
      500,
      'AUTH_TOKEN_GENERATION_ERROR',
      'Unable to generate authentication token for user.'
    );
  }

  return jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

/**
 * Verifies an access JWT and returns `{ id, role }`.
 * Maps malformed/expired tokens to 401 operational errors.
 */
function verifyAccessToken(token) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.');
  }

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret(), {
      algorithms: [JWT_ALGORITHM],
    });
  } catch (err) {
    if (err?.name === 'TokenExpiredError') {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Authentication token has expired.');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token.');
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    typeof payload.role !== 'string' ||
    !payload.role.trim()
  ) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token payload.');
  }

  return {
    id: payload.sub.trim(),
    role: payload.role.trim(),
  };
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
};
