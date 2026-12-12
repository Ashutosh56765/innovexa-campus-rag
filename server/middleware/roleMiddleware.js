const AppError = require('../utils/AppError');

/**
 * Restricts route access to users whose `req.user.role` matches one of `allowedRoles`.
 */
function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles);

  return function roleGuard(req, _res, next) {
    if (!req.user || !req.user.id) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    }

    if (!allowed.has(req.user.role)) {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.')
      );
    }

    return next();
  };
}

module.exports = {
  requireRole,
};
