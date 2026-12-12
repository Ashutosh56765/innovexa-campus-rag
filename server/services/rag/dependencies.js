'use strict';

const { RagError, RAG_ERROR_CODES } = require('./errors');

/**
 * Safely requires a shared backend module outside `server/services/rag/`.
 * Throws a clear RagError when Member 2's shared integration files are not yet present.
 *
 * @param {string} modulePath - Relative module path from `server/services/rag/`.
 * @param {string} description - Human-readable integration name.
 * @returns {unknown} Loaded module exports.
 */
function safeRequireShared(modulePath, description) {
  try {
    return require(modulePath);
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND') {
      throw new RagError(
        RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
        `Required shared integration "${description}" (${modulePath}) is not available yet.`,
        { statusCode: 503, cause: err }
      );
    }
    throw new RagError(
      RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      `Failed to load shared integration "${description}".`,
      { statusCode: 500, cause: err }
    );
  }
}

/**
 * Resolves the shared Mongoose `DocumentChunk` model (`server/models/DocumentChunk.js`).
 *
 * @param {object} [overrides] - Optional dependency overrides for tests.
 * @returns {{ aggregate: Function, base?: { Types?: { ObjectId?: Function } } }} DocumentChunk model.
 */
function getDocumentChunkModel(overrides = {}) {
  if (overrides.DocumentChunk) {
    return overrides.DocumentChunk;
  }

  const mod = safeRequireShared('../../models/DocumentChunk', 'DocumentChunk model');
  const model =
    mod && typeof mod.DocumentChunk?.aggregate === 'function'
      ? mod.DocumentChunk
      : mod && typeof mod.aggregate === 'function'
        ? mod
        : null;

  if (!model) {
    throw new RagError(
      RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      'Shared DocumentChunk model must export { DocumentChunk } with an aggregate() method.',
      { statusCode: 500 }
    );
  }

  return model;
}

/**
 * Resolves the shared Mongoose `Document` model (`server/models/Document.js`).
 *
 * @param {object} [overrides] - Optional dependency overrides for tests.
 * @returns {unknown} Document model.
 */
function getDocumentModel(overrides = {}) {
  if (overrides.Document) {
    return overrides.Document;
  }

  const mod = safeRequireShared('../../models/Document', 'Document model');
  const model = mod?.Document || mod;

  if (!model) {
    throw new RagError(
      RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      'Shared Document model must export { Document }.',
      { statusCode: 500 }
    );
  }

  return model;
}

/**
 * Resolves the shared Google Gemini client (`server/config/gemini.js`).
 * Never creates a duplicate Gemini client.
 *
 * @param {object} [overrides] - Optional dependency overrides for tests.
 * @returns {object} Shared Gemini client instance.
 */
function getGeminiClient(overrides = {}) {
  if (overrides.genAI) {
    return overrides.genAI;
  }

  const mod = safeRequireShared('../../config/gemini', 'Shared Gemini client');

  let client;
  let isModernSdk = false;
  let isLegacySdk = false;
  try {
    client = mod?.genAI || mod;
    isModernSdk = Boolean(
      client &&
        client.models &&
        (typeof client.models.embedContent === 'function' ||
          typeof client.models.generateContent === 'function')
    );
    isLegacySdk = Boolean(
      client && typeof client.getGenerativeModel === 'function'
    );
  } catch (err) {
    if (err instanceof RagError) {
      throw err;
    }
    if (err && err.code === 'GEMINI_CONFIGURATION_ERROR') {
      throw new RagError(
        RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
        'Shared Gemini client is unavailable.',
        { statusCode: 503 }
      );
    }
    throw err;
  }

  if (!isModernSdk && !isLegacySdk) {
    throw new RagError(
      RAG_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      'Shared Gemini client in server/config/gemini must export { genAI } using a supported Gemini SDK.',
      { statusCode: 500 }
    );
  }

  return client;
}

module.exports = {
  getDocumentChunkModel,
  getDocumentModel,
  getGeminiClient,
};
