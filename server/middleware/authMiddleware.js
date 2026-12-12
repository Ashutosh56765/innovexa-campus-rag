const mongoose = require('mongoose');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const { verifyAccessToken } = require('../utils/jwt');

/**
 * Authenticates requests using a stateless `Authorization: Bearer <token>` header.
 * Attaches `req.user = { id, role }` on success.
 */
function authenticate(req, _res, next) {
  const authHeader = typeof req.get === 'function'
    ? req.get('authorization')
    : req.headers?.authorization;

  if (typeof authHeader !== 'string' || authHeader.trim().length === 0) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return next(
      new AppError(401, 'UNAUTHORIZED', 'Authorization header must use Bearer token format.')
    );
  }

  try {
    const decoded = verifyAccessToken(parts[1]);

    if (!mongoose.isValidObjectId(decoded.id) || !User.ROLES.includes(decoded.role)) {
      return next(new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token payload.'));
    }

    req.user = {
      id: decoded.id,
      role: decoded.role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticate,
};
