'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { RagError, RAG_ERROR_CODES } = require('./errors');

const ENV_CANDIDATE_PATHS = [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../.env'),
];

let standaloneEnvLoaded = false;

/**
 * Parses a `.env` file content into key/value pairs without requiring external dependencies.
 *
 * @param {string} rawContent - Raw `.env` file text.
 * @returns {Record<string, string>} Parsed environment variables.
 */
function parseEnvContent(rawContent) {
  const result = {};
  const lines = rawContent.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const line = trimmed.startsWith('export ')
      ? trimmed.slice(7).trim()
      : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = line.slice(eqIndex + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    } else {
      const commentIndex = value.indexOf(' #');
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trimEnd();
      }
    }

    result[key] = value;
  }

  return result;
}

/**
 * Loads existing `.env` files (`server/.env` and repo root `.env`) once for standalone RAG usage
 * without modifying `.env` or overwriting already-set `process.env` variables.
 *
 * @param {string[]} [candidatePaths] - Optional custom `.env` file paths.
 * @param {boolean} [force=false] - Force reload (used in tests).
 */
function loadStandaloneEnv(candidatePaths = ENV_CANDIDATE_PATHS, force = false) {
  if (standaloneEnvLoaded && !force) {
    return;
  }

  for (const filePath of candidatePaths) {
    if (!fs.existsSync(filePath)) {
      continue;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = parseEnvContent(content);
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }

  if (candidatePaths === ENV_CANDIDATE_PATHS) {
    standaloneEnvLoaded = true;
  }
}

const PLACEHOLDER_VALUES = new Set([
  'your_vector_search_index_name',
  'your_gemini_embedding_model',
  'your_gemini_generation_model',
  'your_google_gemini_api_key',
]);

const DEFAULT_TOP_K = 8;
const MAX_TOP_K = 20;

const DEFAULT_NUM_CANDIDATES = 80;
const MAX_NUM_CANDIDATES = 200;

const DEFAULT_MIN_SCORE = 0.55;

const DEFAULT_MAX_CHUNKS = 6;
const MAX_CHUNKS_LIMIT = 12;

const DEFAULT_MAX_CONTEXT_CHARS = 12000;
const MAX_CONTEXT_CHARS_LIMIT = 32000;

const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
const MIN_REQUEST_TIMEOUT_MS = 1000;
const MAX_REQUEST_TIMEOUT_MS = 60000;

const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRIES_LIMIT = 3;

const MAX_EMBEDDING_DIMENSIONS = 8192;

/**
 * Validates that a required environment setting is present and not an .env.example placeholder.
 *
 * @param {string | undefined} rawValue - Configured string value.
 * @param {string} envName - Environment variable name.
 * @returns {string} Validated trimmed value.
 */
function requireConfiguredString(rawValue, envName) {
  if (typeof rawValue !== 'string') {
    throw new RagError(
      RAG_ERROR_CODES.CONFIGURATION_ERROR,
      `Missing required RAG configuration: ${envName}.`,
      { statusCode: 500 }
    );
  }

  const trimmed = rawValue.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed)) {
    throw new RagError(
      RAG_ERROR_CODES.CONFIGURATION_ERROR,
      `Invalid or placeholder RAG configuration for ${envName}.`,
      { statusCode: 500 }
    );
  }

  return trimmed;
}

/**
 * Parses an optional positive integer setting with a safe fallback.
 *
 * @param {unknown} rawValue - Candidate value.
 * @param {number} fallback - Default value when omitted.
 * @param {string} settingName - Setting name for diagnostics.
 * @returns {number} Positive integer.
 */
/**
 * Parses an optional integer setting within [minValue, maxValue] with a safe fallback.
 *
 * @param {unknown} rawValue - Candidate value.
 * @param {number} fallback - Default value when omitted.
 * @param {string} settingName - Setting name for diagnostics.
 * @param {number} minValue - Inclusive minimum allowed integer.
 * @param {number} maxValue - Inclusive maximum allowed integer.
 * @returns {number} Bounded integer.
 */
function parseBoundedInt(rawValue, fallback, settingName, minValue, maxValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < minValue || parsed > maxValue) {
    throw new RagError(
      RAG_ERROR_CODES.CONFIGURATION_ERROR,
      `RAG configuration ${settingName} must be an integer between ${minValue} and ${maxValue}.`,
      { statusCode: 500 }
    );
  }

  return parsed;
}

/**
 * Parses an optional unit-interval score threshold in [0, 1].
 *
 * @param {unknown} rawValue - Candidate threshold.
 * @param {number} fallback - Default threshold when omitted.
 * @param {string} settingName - Setting name for diagnostics.
 * @returns {number} Score threshold in [0, 1].
 */
function parseScoreThreshold(rawValue, fallback, settingName) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new RagError(
      RAG_ERROR_CODES.CONFIGURATION_ERROR,
      `RAG configuration ${settingName} must be a number between 0 and 1.`,
      { statusCode: 500 }
    );
  }

  return parsed;
}

/**
 * Resolves runtime RAG configuration from environment variables and optional overrides.
 * Fails closed when required settings are missing.
 *
 * @param {object} [overrides] - Optional configuration overrides.
 * @param {boolean} [options.requireGenerationModel=true] - Require generation model config.
 * @param {boolean} [options.requireVectorIndex=true] - Require vector index config.
 * @returns {object} Validated RAG configuration object.
 */
function getRagConfig(overrides = {}, options = {}) {
  loadStandaloneEnv();

  const {
    requireGenerationModel = true,
    requireVectorIndex = true,
  } = options;

  const env = process.env;

  const embeddingModel = requireConfiguredString(
    overrides.embeddingModel ?? env.GEMINI_EMBEDDING_MODEL,
    'GEMINI_EMBEDDING_MODEL'
  );

  const generationModel = requireGenerationModel
    ? requireConfiguredString(
        overrides.generationModel ?? env.GEMINI_GENERATION_MODEL,
        'GEMINI_GENERATION_MODEL'
      )
    : (overrides.generationModel ?? env.GEMINI_GENERATION_MODEL ?? null);

  const vectorIndexName = requireVectorIndex
    ? requireConfiguredString(
        overrides.vectorIndexName ?? env.MONGODB_VECTOR_INDEX_NAME,
        'MONGODB_VECTOR_INDEX_NAME'
      )
    : (overrides.vectorIndexName ?? env.MONGODB_VECTOR_INDEX_NAME ?? null);

  const rawDimensions =
    overrides.embeddingDimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;
  const embeddingDimensions =
    rawDimensions === undefined || rawDimensions === null || rawDimensions === ''
      ? null
      : parseBoundedInt(
          rawDimensions,
          0,
          'GEMINI_EMBEDDING_DIMENSIONS',
          1,
          MAX_EMBEDDING_DIMENSIONS
        );

  const topK = parseBoundedInt(
    overrides.topK ?? env.RAG_TOP_K,
    DEFAULT_TOP_K,
    'RAG_TOP_K',
    1,
    MAX_TOP_K
  );
  const numCandidates = Math.max(
    topK,
    parseBoundedInt(
      overrides.numCandidates ?? env.RAG_NUM_CANDIDATES,
      DEFAULT_NUM_CANDIDATES,
      'RAG_NUM_CANDIDATES',
      1,
      MAX_NUM_CANDIDATES
    )
  );
  const minScore = parseScoreThreshold(
    overrides.minScore ?? env.RAG_MIN_SCORE,
    DEFAULT_MIN_SCORE,
    'RAG_MIN_SCORE'
  );
  const maxChunks = Math.min(
    topK,
    parseBoundedInt(
      overrides.maxChunks ?? env.RAG_MAX_CHUNKS,
      DEFAULT_MAX_CHUNKS,
      'RAG_MAX_CHUNKS',
      1,
      MAX_CHUNKS_LIMIT
    )
  );
  const maxContextChars = parseBoundedInt(
    overrides.maxContextChars ?? env.RAG_MAX_CONTEXT_CHARS,
    DEFAULT_MAX_CONTEXT_CHARS,
    'RAG_MAX_CONTEXT_CHARS',
    1,
    MAX_CONTEXT_CHARS_LIMIT
  );
  const requestTimeoutMs = parseBoundedInt(
    overrides.requestTimeoutMs ?? env.RAG_REQUEST_TIMEOUT_MS,
    DEFAULT_REQUEST_TIMEOUT_MS,
    'RAG_REQUEST_TIMEOUT_MS',
    MIN_REQUEST_TIMEOUT_MS,
    MAX_REQUEST_TIMEOUT_MS
  );
  const maxRetries = parseBoundedInt(
    overrides.maxRetries ?? env.RAG_MAX_RETRIES,
    DEFAULT_MAX_RETRIES,
    'RAG_MAX_RETRIES',
    0,
    MAX_RETRIES_LIMIT
  );

  return Object.freeze({
    embeddingModel,
    generationModel,
    vectorIndexName,
    embeddingDimensions,
    vectorField: 'embedding',
    topK,
    numCandidates,
    minScore,
    maxChunks,
    maxContextChars,
    requestTimeoutMs,
    maxRetries,
  });
}

module.exports = {
  MAX_TOP_K,
  MAX_NUM_CANDIDATES,
  MAX_CHUNKS_LIMIT,
  MAX_CONTEXT_CHARS_LIMIT,
  MIN_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  MAX_RETRIES_LIMIT,
  MAX_EMBEDDING_DIMENSIONS,
  loadStandaloneEnv,
  getRagConfig,
  requireConfiguredString,
};
