const { z } = require('zod');
const AppError = require('../utils/AppError');

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const DANGEROUS_KEY_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Reusable Zod schema for validating 24-character MongoDB ObjectId strings.
 */
const objectIdSchema = z
  .string({ error: 'Identifier must be a string.' })
  .trim()
  .regex(OBJECT_ID_REGEX, 'Invalid resource identifier format.');

/**
 * Recursively detects MongoDB operator keys (`$...`), dot-notation keys,
 * null bytes in keys, or prototype-pollution keys in parsed request payloads.
 */
function hasDangerousMongoKeys(value, seen = new Set()) {
  if (!value || typeof value !== 'object') {
    return false;
  }

  if (seen.has(value)) {
    return false;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.some((item) => hasDangerousMongoKeys(item, seen));
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (
      key.startsWith('$') ||
      key.includes('.') ||
      key.includes('\0') ||
      DANGEROUS_KEY_NAMES.has(key)
    ) {
      return true;
    }

    if (hasDangerousMongoKeys(value[key], seen)) {
      return true;
    }
  }

  return false;
}

function formatZodIssues(issues) {
  return issues
    .map((issue) => {
      const path = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join('.') : '';
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

/**
 * Express middleware factory that validates `body`, `params`, and `query`
 * against Zod schemas and blocks MongoDB operator/prototype-pollution keys.
 */
function validateRequest(schemas = {}) {
  const parts = ['params', 'query', 'body'].filter((part) => Boolean(schemas[part]));

  return function requestValidator(req, _res, next) {
    for (const part of ['params', 'query', 'body']) {
      if (req[part] !== undefined && hasDangerousMongoKeys(req[part])) {
        return next(
          new AppError(400, 'VALIDATION_ERROR', 'Request contains disallowed key names.')
        );
      }
    }

    for (const part of parts) {
      const result = schemas[part].safeParse(req[part]);
      if (!result.success) {
        const message = formatZodIssues(result.error.issues) || 'Invalid request input.';
        return next(new AppError(400, 'VALIDATION_ERROR', message));
      }
      req[part] = result.data;
    }

    return next();
  };
}

module.exports = {
  objectIdSchema,
  hasDangerousMongoKeys,
  validateRequest,
};
