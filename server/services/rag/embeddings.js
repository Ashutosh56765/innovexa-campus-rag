'use strict';

const { getRagConfig } = require('./config');
const { getGeminiClient } = require('./dependencies');
const {
  RagError,
  RAG_ERROR_CODES,
  classifyProviderError,
} = require('./errors');

const MAX_EMBED_TEXT_CHARS = 8000;
const MAX_EMBED_BATCH_CHUNKS = 100;
const MAX_EMBED_BATCH_TOTAL_CHARS = 250000;
const ABORT_SETTLE_GRACE_MS = 50;

/**
 * Runs an async operation with a hard timeout and AbortSignal cancellation.
 * Tracks whether an aborted operation actually settled so retries never overlap
 * with a still-running request.
 *
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} fn - Async operation accepting an AbortSignal.
 * @param {number} timeoutMs - Timeout in milliseconds.
 * @param {string} stage - Stage name for error reporting.
 * @returns {Promise<T>} Operation result.
 */
async function withTimeout(fn, timeoutMs, stage) {
  const controller = new AbortController();
  let settled = false;
  let timerId;

  const operationPromise = Promise.resolve()
    .then(() => fn(controller.signal))
    .finally(() => {
      settled = true;
    });
  // Prevent unhandled rejection warnings if a non-cancellable SDK rejects after timeout.
  operationPromise.catch(() => {});

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const timeoutError = new RagError(
        RAG_ERROR_CODES.TIMEOUT_ERROR,
        `Gemini ${stage} request exceeded ${timeoutMs}ms timeout.`,
        { statusCode: 504 }
      );
      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });

  try {
    return await Promise.race([operationPromise, timeoutPromise]);
  } catch (err) {
    if (!settled) {
      let graceTimer;
      await Promise.race([
        operationPromise.then(
          () => true,
          () => true
        ),
        new Promise((resolve) => {
          graceTimer = setTimeout(() => resolve(false), ABORT_SETTLE_GRACE_MS);
        }),
      ]);
      clearTimeout(graceTimer);

      if (!settled && err instanceof RagError) {
        err.stillRunning = true;
      }
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Retries transient upstream provider failures (rate limits and cancelled timeouts)
 * with exponential backoff, never starting a retry while a previous request is still running.
 *
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} operation - Operation accepting an AbortSignal.
 * @param {number} maxRetries - Maximum number of retries.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds.
 * @param {string} stage - Either 'embedding' or 'generation'.
 * @returns {Promise<T>} Operation result.
 */
async function executeWithRetry(operation, maxRetries, timeoutMs, stage) {
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await withTimeout(operation, timeoutMs, stage);
    } catch (err) {
      const stillRunning = Boolean(err?.stillRunning);
      const classified = classifyProviderError(err, stage);
      lastError = classified;

      const isTransient =
        classified.code === RAG_ERROR_CODES.RATE_LIMIT_ERROR ||
        classified.code === RAG_ERROR_CODES.TIMEOUT_ERROR;

      if (stillRunning || !isTransient || attempt >= maxRetries) {
        throw classified;
      }

      const backoffMs = Math.min(1000 * 2 ** attempt, 4000);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  throw lastError;
}

/**
 * Extracts a numeric vector from either `@google/genai` or `@google/generative-ai` embedding responses.
 *
 * @param {unknown} response - Raw SDK embedding response.
 * @param {number | null} expectedDimensions - Configured embedding dimension count, if specified.
 * @returns {number[]} Validated embedding vector.
 */
function extractAndValidateVector(response, expectedDimensions) {
  let values = null;

  if (Array.isArray(response?.embeddings) && response.embeddings[0]?.values) {
    values = response.embeddings[0].values;
  } else if (Array.isArray(response?.embedding?.values)) {
    values = response.embedding.values;
  } else if (Array.isArray(response?.values)) {
    values = response.values;
  }

  if (!Array.isArray(values) || values.length === 0) {
    throw new RagError(
      RAG_ERROR_CODES.EMBEDDING_ERROR,
      'Gemini embedding response did not contain a valid non-empty vector.',
      { statusCode: 502 }
    );
  }

  for (let i = 0; i < values.length; i += 1) {
    if (typeof values[i] !== 'number' || !Number.isFinite(values[i])) {
      throw new RagError(
        RAG_ERROR_CODES.EMBEDDING_ERROR,
        'Gemini embedding vector contains non-numeric or non-finite values.',
        { statusCode: 502 }
      );
    }
  }

  if (expectedDimensions !== null && values.length !== expectedDimensions) {
    throw new RagError(
      RAG_ERROR_CODES.EMBEDDING_ERROR,
      `Embedding dimension mismatch: expected ${expectedDimensions}, received ${values.length}.`,
      { statusCode: 500 }
    );
  }

  return values;
}

/**
 * Calls the shared Gemini client to generate an embedding vector for a single text input.
 * Forwards AbortSignal and configured outputDimensionality when supported by the underlying Gemini SDK.
 *
 * @param {object} genAI - Shared Gemini client.
 * @param {string} modelName - Configured embedding model name.
 * @param {string} text - Input text to embed.
 * @param {string} taskType - Gemini embedding task type hint.
 * @param {AbortSignal} signal - Cancellation signal for timeout control.
 * @param {number | null} [outputDimensionality=null] - Configured output embedding dimensions.
 * @returns {Promise<unknown>} Raw SDK response.
 */
async function callGeminiEmbed(
  genAI,
  modelName,
  text,
  taskType,
  signal,
  outputDimensionality = null
) {
  const hasDimensions =
    typeof outputDimensionality === 'number' &&
    Number.isInteger(outputDimensionality) &&
    outputDimensionality > 0;

  if (genAI.models && typeof genAI.models.embedContent === 'function') {
    const config = { taskType, abortSignal: signal };
    if (hasDimensions) {
      config.outputDimensionality = outputDimensionality;
    }
    const request = {
      model: modelName,
      contents: text,
      config,
    };
    return genAI.models.embedContent(request);
  }

  if (typeof genAI.getGenerativeModel === 'function') {
    const model = genAI.getGenerativeModel({ model: modelName });
    const request = {
      content: { parts: [{ text }] },
      taskType,
    };
    if (hasDimensions) {
      request.outputDimensionality = outputDimensionality;
    }
    return model.embedContent(request, { signal });
  }

  throw new RagError(
    RAG_ERROR_CODES.CONFIGURATION_ERROR,
    'Shared Gemini client does not support embedding operations.',
    { statusCode: 500 }
  );
}

/**
 * Generates and validates a single query embedding vector.
 *
 * @param {string} question - Validated user question.
 * @param {object} [options] - Optional config or dependency overrides.
 * @returns {Promise<number[]>} Validated query embedding vector.
 */
async function embedQuery(question, options = {}) {
  if (typeof question !== 'string' || !question.trim()) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'Cannot embed an empty question.',
      { statusCode: 400 }
    );
  }

  const trimmedQuestion = question.trim();
  if (trimmedQuestion.length > MAX_EMBED_TEXT_CHARS) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      `Embedding input exceeds maximum length of ${MAX_EMBED_TEXT_CHARS} characters.`,
      { statusCode: 400 }
    );
  }

  const config = getRagConfig(options.config, {
    requireGenerationModel: false,
    requireVectorIndex: false,
  });
  const genAI = getGeminiClient(options.dependencies);

  const response = await executeWithRetry(
    (signal) =>
      callGeminiEmbed(
        genAI,
        config.embeddingModel,
        trimmedQuestion,
        'RETRIEVAL_QUERY',
        signal,
        config.embeddingDimensions
      ),
    config.maxRetries,
    config.requestTimeoutMs,
    'embedding'
  );

  return extractAndValidateVector(response, config.embeddingDimensions);
}

/**
 * Generates embedding vectors for document chunks during ingestion.
 * Preserves order, enforces batch/text upper bounds, and validates consistent dimensions.
 *
 * @param {Array<string | { content?: string, text?: string }>} chunks - Texts or chunk objects.
 * @param {object} [options] - Optional config or dependency overrides.
 * @returns {Promise<number[][]>} Array of validated embedding vectors.
 */
async function embedChunks(chunks, options = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      'embedChunks requires a non-empty array of chunks or strings.',
      { statusCode: 400 }
    );
  }

  if (chunks.length > MAX_EMBED_BATCH_CHUNKS) {
    throw new RagError(
      RAG_ERROR_CODES.VALIDATION_ERROR,
      `embedChunks batch exceeds maximum of ${MAX_EMBED_BATCH_CHUNKS} chunks.`,
      { statusCode: 400 }
    );
  }

  const normalizedTexts = [];
  let totalBatchChars = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const item = chunks[i];
    const rawText =
      typeof item === 'string'
        ? item
        : typeof item?.content === 'string'
          ? item.content
          : typeof item?.text === 'string'
            ? item.text
            : '';

    const trimmed = rawText.trim();
    if (!trimmed) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `Chunk at index ${i} has empty text content and cannot be embedded.`,
        { statusCode: 400 }
      );
    }

    if (trimmed.length > MAX_EMBED_TEXT_CHARS) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `Chunk at index ${i} exceeds maximum length of ${MAX_EMBED_TEXT_CHARS} characters.`,
        { statusCode: 400 }
      );
    }

    totalBatchChars += trimmed.length;
    if (totalBatchChars > MAX_EMBED_BATCH_TOTAL_CHARS) {
      throw new RagError(
        RAG_ERROR_CODES.VALIDATION_ERROR,
        `embedChunks batch exceeds maximum total size of ${MAX_EMBED_BATCH_TOTAL_CHARS} characters.`,
        { statusCode: 400 }
      );
    }

    normalizedTexts.push(trimmed);
  }

  const config = getRagConfig(options.config, {
    requireGenerationModel: false,
    requireVectorIndex: false,
  });
  const genAI = getGeminiClient(options.dependencies);

  const vectors = [];
  let expectedLength = config.embeddingDimensions;

  for (let i = 0; i < normalizedTexts.length; i += 1) {
    const text = normalizedTexts[i];

    const response = await executeWithRetry(
      (signal) =>
        callGeminiEmbed(
          genAI,
          config.embeddingModel,
          text,
          'RETRIEVAL_DOCUMENT',
          signal,
          config.embeddingDimensions
        ),
      config.maxRetries,
      config.requestTimeoutMs,
      'embedding'
    );

    const vector = extractAndValidateVector(response, expectedLength);
    if (expectedLength === null) {
      expectedLength = vector.length;
    }
    vectors.push(vector);
  }

  return vectors;
}

module.exports = {
  MAX_EMBED_TEXT_CHARS,
  MAX_EMBED_BATCH_CHUNKS,
  MAX_EMBED_BATCH_TOTAL_CHARS,
  embedQuery,
  embedChunks,
  extractAndValidateVector,
  executeWithRetry,
};
