'use strict';

const { RagError, RAG_ERROR_CODES } = require('./errors');

const MAX_QUESTION_LENGTH = 2000;
const MAX_CATEGORY_LENGTH = 64;
const MAX_DOCUMENT_IDS = 50;

const ALLOWED_ROLES = new Set(['student', 'staff', 'admin']);
const ALLOWED_DOCUMENT_TYPES = new Set(['official', 'personal']);
const ALLOWED_FILTER_KEYS = new Set(['documentType', 'category', 'documentIds']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const SAFE_CATEGORY_REGEX = /^[a-zA-Z0-9 _-]+$/;

/**
 * Strips dangerous ASCII control characters while preserving tabs and newlines.
 *
 * @param {string} value - Raw text input.
 * @returns {string} Cleaned text.
 */
function stripControlCharacters(value) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/**
 * Validates and normalizes a MongoDB ObjectId string or BSON ObjectId instance.
 *
 * @param {unknown} rawId - Candidate identifier.
 * @param {string} fieldName - Field label for error messages.
 * @param {string} [errorCode] - Error code to throw on failure.
 * @param {number} [statusCode] - Suggested HTTP status code.
 * @returns {string} Normalized 24-character hex ObjectId string.
 */
function normalizeObjectIdString(
  rawId,
  fieldName,
  errorCode = RAG_ERROR_CODES.VALIDATION_ERROR,
  statusCode = 400
) {
  let candidate = null;

  if (typeof rawId === 'string') {
    candidate = rawId.trim();
  } else if (
    rawId &&
    typeof rawId === 'object' &&
    typeof rawId.toHexString === 'function'
  ) {
    candidate = String(rawId.toHexString()).trim();
  } else if (
    rawId &&
    typeof rawId === 'object' &&
    rawId._bsontype === 'ObjectId' &&
    typeof rawId.toString === 'function'
  ) {
    candidate = String(rawId.toString()).trim();
  }

  if (!candidate || !OBJECT_ID_HEX_REGEX.test(candidate)) {
    throw new RagError(
      errorCode,
      `${fieldName} must be a valid 24-character ObjectId.`,
      { statusCode }
    );
  }

  return candidate.toLowerCase();
}

/**
 * Validates the user's natural-language question.
 *
 * @param {unknown} rawQuestion - Candidate question string.
 * @returns {string} Sanitized, trimmed question.
 */
function validateQuestion(rawQuestion) {
  if (typeof rawQuestion !== 'string') {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'Question must be a non-empty string.',
      { statusCode: 400 }
    );
  }

  const cleaned = stripControlCharacters(rawQuestion).trim();
  if (!cleaned) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'Question cannot be empty.',
      { statusCode: 400 }
    );
  }

  if (cleaned.length > MAX_QUESTION_LENGTH) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      `Question exceeds the maximum allowed length of ${MAX_QUESTION_LENGTH} characters.`,
      { statusCode: 400 }
    );
  }

  return cleaned;
}

/**
 * Validates required authorization attributes (`ownerId` and `role`).
 * Fails closed when either attribute is missing or invalid.
 *
 * @param {unknown} rawOwnerId - Authenticated user ID.
 * @param {unknown} rawRole - Authenticated user role.
 * @returns {{ ownerId: string, role: string }} Normalized authorization context.
 */
function validateAuthorizationContext(rawOwnerId, rawRole) {
  if (rawOwnerId === undefined || rawOwnerId === null || rawOwnerId === '') {
    throw new RagError(
      RAG_ERROR_CODES.AUTHORIZATION_ERROR,
      'Authorization context requires a valid ownerId.',
      { statusCode: 403 }
    );
  }

  const ownerId = normalizeObjectIdString(
    rawOwnerId,
    'ownerId',
    RAG_ERROR_CODES.AUTHORIZATION_ERROR,
    403
  );

  if (typeof rawRole !== 'string') {
    throw new RagError(
      RAG_ERROR_CODES.AUTHORIZATION_ERROR,
      'Authorization context requires a valid role.',
      { statusCode: 403 }
    );
  }

  const role = rawRole.trim().toLowerCase();
  if (!ALLOWED_ROLES.has(role)) {
    throw new RagError(
      RAG_ERROR_CODES.AUTHORIZATION_ERROR,
      'Unrecognized user role for RAG retrieval.',
      { statusCode: 403 }
    );
  }

  return { ownerId, role };
}

/**
 * Checks whether a value is a plain object without custom prototypes.
 *
 * @param {unknown} value - Candidate value.
 * @returns {boolean} True when value is a plain object.
 */
function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Validates and sanitizes optional retrieval filters.
 * Ensures user filters can only narrow scope and never inject NoSQL operators or override ownership.
 *
 * @param {unknown} rawFilters - Optional filter object from caller.
 * @returns {{ documentType?: 'official' | 'personal', category?: string, documentIds?: string[] }} Sanitized filters.
 */
function validateFilters(rawFilters) {
  if (rawFilters === undefined || rawFilters === null) {
    return {};
  }

  if (!isPlainObject(rawFilters)) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'Filters must be a plain object.',
      { statusCode: 400 }
    );
  }

  const ownKeys = Reflect.ownKeys(rawFilters);
  for (const key of ownKeys) {
    if (typeof key !== 'string') {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter keys must be strings.',
        { statusCode: 400 }
      );
    }

    if (FORBIDDEN_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `Disallowed filter key "${key}".`,
        { statusCode: 400 }
      );
    }

    if (!ALLOWED_FILTER_KEYS.has(key)) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `Unsupported filter key "${key}".`,
        { statusCode: 400 }
      );
    }
  }

  const sanitized = {};

  if (
    rawFilters.documentType !== undefined &&
    rawFilters.documentType !== null &&
    rawFilters.documentType !== ''
  ) {
    if (typeof rawFilters.documentType !== 'string') {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter "documentType" must be a string.',
        { statusCode: 400 }
      );
    }

    const docType = rawFilters.documentType.trim().toLowerCase();
    if (!ALLOWED_DOCUMENT_TYPES.has(docType)) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter "documentType" must be either "official" or "personal".',
        { statusCode: 400 }
      );
    }
    sanitized.documentType = docType;
  }

  if (
    rawFilters.category !== undefined &&
    rawFilters.category !== null &&
    rawFilters.category !== ''
  ) {
    if (typeof rawFilters.category !== 'string') {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter "category" must be a string.',
        { statusCode: 400 }
      );
    }

    const category = stripControlCharacters(rawFilters.category).trim();
    if (
      !category ||
      category.length > MAX_CATEGORY_LENGTH ||
      !SAFE_CATEGORY_REGEX.test(category)
    ) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter "category" contains invalid characters or exceeds length limits.',
        { statusCode: 400 }
      );
    }
    sanitized.category = category;
  }

  if (rawFilters.documentIds !== undefined && rawFilters.documentIds !== null) {
    if (!Array.isArray(rawFilters.documentIds)) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        'Filter "documentIds" must be an array.',
        { statusCode: 400 }
      );
    }

    if (rawFilters.documentIds.length > MAX_DOCUMENT_IDS) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `Filter "documentIds" cannot exceed ${MAX_DOCUMENT_IDS} entries.`,
        { statusCode: 400 }
      );
    }

    if (rawFilters.documentIds.length > 0) {
      const seen = new Set();
      const normalizedIds = [];
      for (const rawId of rawFilters.documentIds) {
        const id = normalizeObjectIdString(
          rawId,
          'filters.documentIds[]',
          RAG_ERROR_CODES.VALIDATION_ERROR,
          400
        );
        if (!seen.has(id)) {
          seen.add(id);
          normalizedIds.push(id);
        }
      }
      sanitized.documentIds = normalizedIds;
    }
  }

  return sanitized;
}

/**
 * Validates the complete input payload to `generateGroundedAnswer`.
 *
 * @param {object} input - Input arguments.
 * @returns {{ question: string, ownerId: string, role: string, filters: object }} Validated input.
 */
function validateRagInput(input) {
  if (!isPlainObject(input)) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'RAG input payload must be an object.',
      { statusCode: 400 }
    );
  }

  const question = validateQuestion(input.question);
  const { ownerId, role } = validateAuthorizationContext(input.ownerId, input.role);
  const filters = validateFilters(input.filters);

  return {
    question,
    ownerId,
    role,
    filters,
  };
}

module.exports = {
  MAX_QUESTION_LENGTH,
  MAX_DOCUMENT_IDS,
  ALLOWED_ROLES,
  ALLOWED_DOCUMENT_TYPES,
  stripControlCharacters,
  normalizeObjectIdString,
  validateQuestion,
  validateAuthorizationContext,
  validateFilters,
  validateRagInput,
};
