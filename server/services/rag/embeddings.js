'use strict';

const crypto = require('node:crypto');
const { getRagConfig } = require('./config');
const { getGeminiClient } = require('./dependencies');
const {
  RagError,
  RAG_ERROR_CODES,
  classifyProviderError,
} = require('./errors');

const MAX_EMBED_TEXT_CHARS = 8000;
const MAX_EMBED_BATCH_CHUNKS = 100;
const MAX_EMBED_SUB_BATCH_CHUNKS = 20;
const MAX_EMBED_SUB_BATCH_CHARS = 60000;
const MAX_EMBED_BATCH_TOTAL_CHARS = 250000;
const MAX_EMBED_CONCURRENCY = 2;
const DEFAULT_BASE_BACKOFF_MS = 1000;
const DEFAULT_MAX_BACKOFF_MS = 15000;
const DEFAULT_MAX_PROVIDER_DELAY_MS = 30000;
const MAX_EMBED_CACHE_ENTRIES = 500;
const EMBED_CACHE_TTL_MS = 15 * 60 * 1000;
const ABORT_SETTLE_GRACE_MS = 50;

const embeddingCache = new Map();
let activeEmbedRequests = 0;
const embedWaitQueue = [];

function clearEmbeddingCache() {
  embeddingCache.clear();
}

function buildEmbeddingCacheKey(modelName, outputDimensionality, text) {
  const hash = crypto
    .createHash('sha256')
    .update(`${modelName}::${outputDimensionality ?? 'auto'}::${text}`)
    .digest('hex');
  return hash;
}

function getCachedEmbedding(cacheKey, expectedLength) {
  const entry = embeddingCache.get(cacheKey);
  if (!entry) {
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    embeddingCache.delete(cacheKey);
    return null;
  }
  if (expectedLength !== null && entry.vector.length !== expectedLength) {
    return null;
  }
  return entry.vector.slice();
}

function setCachedEmbedding(cacheKey, vector) {
  if (embeddingCache.size >= MAX_EMBED_CACHE_ENTRIES) {
    const oldestKey = embeddingCache.keys().next().value;
    if (oldestKey !== undefined) {
      embeddingCache.delete(oldestKey);
    }
  }
  embeddingCache.set(cacheKey, {
    vector: vector.slice(),
    expiresAt: Date.now() + EMBED_CACHE_TTL_MS,
  });
}

async function runWithEmbeddingConcurrencyLimit(task, maxConcurrent = MAX_EMBED_CONCURRENCY) {
  if (activeEmbedRequests >= maxConcurrent) {
    await new Promise((resolve) => embedWaitQueue.push(resolve));
  }
  activeEmbedRequests += 1;
  try {
    return await task();
  } finally {
    activeEmbedRequests -= 1;
    const next = embedWaitQueue.shift();
    if (next) {
      next();
    }
  }
}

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
        { statusCode: 504, retryable: true }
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
 * Retries transient upstream provider failures (temporary rate limits, timeouts, and 5xx errors)
 * with bounded exponential backoff + jitter and respects provider retry-delay hints.
 * Never retries permanent auth/quota/4xx failures and never overlaps still-running requests.
 *
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} operation - Operation accepting an AbortSignal.
 * @param {number} maxRetries - Maximum number of retries.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds.
 * @param {string} stage - Either 'embedding' or 'generation'.
 * @param {object} [retryOptions] - Optional backoff bounds (primarily for testing).
 * @returns {Promise<T>} Operation result.
 */
async function executeWithRetry(
  operation,
  maxRetries,
  timeoutMs,
  stage,
  retryOptions = {}
) {
  const baseDelayMs =
    typeof retryOptions.baseDelayMs === 'number' && retryOptions.baseDelayMs >= 0
      ? retryOptions.baseDelayMs
      : DEFAULT_BASE_BACKOFF_MS;
  const maxBackoffMs =
    typeof retryOptions.maxBackoffMs === 'number' && retryOptions.maxBackoffMs >= 0
      ? retryOptions.maxBackoffMs
      : DEFAULT_MAX_BACKOFF_MS;
  const maxProviderDelayMs =
    typeof retryOptions.maxProviderDelayMs === 'number' && retryOptions.maxProviderDelayMs >= 0
      ? retryOptions.maxProviderDelayMs
      : DEFAULT_MAX_PROVIDER_DELAY_MS;
  const randomFn = typeof retryOptions.randomFn === 'function' ? retryOptions.randomFn : Math.random;

  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await withTimeout(operation, timeoutMs, stage);
    } catch (err) {
      const stillRunning = Boolean(err?.stillRunning);
      const classified = classifyProviderError(err, stage);
      lastError = classified;

      if (stillRunning || !classified.retryable || attempt >= maxRetries) {
        throw classified;
      }

      if (classified.retryAfterMs && classified.retryAfterMs > maxProviderDelayMs) {
        throw classified;
      }

      const expMs = Math.min(baseDelayMs * 2 ** attempt, maxBackoffMs);
      // Equal jitter in [0.5 * expMs, 1.0 * expMs] prevents synchronized retry bursts.
      const jitterFactor = 0.5 + randomFn() * 0.5;
      const jitteredMs = Math.round(expMs * jitterFactor);

      let delayMs = jitteredMs;
      if (classified.retryAfterMs && classified.retryAfterMs > 0) {
        const providerJitterMs = Math.round(randomFn() * Math.min(250, Math.max(10, Math.round(baseDelayMs * 0.25))));
        delayMs = Math.min(Math.max(classified.retryAfterMs, jitteredMs) + providerJitterMs, maxProviderDelayMs);
      }

      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError;
}

function validateSingleVectorValues(values, expectedDimensions) {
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

  return validateSingleVectorValues(values, expectedDimensions);
}

/**
 * Extracts an array of embedding vectors from a batch `@google/genai` response.
 * Returns null when a simplified test mock only returned a single vector for a multi-item batch.
 */
function extractBatchVectors(response, expectedCount, expectedDimensions) {
  if (!Array.isArray(response?.embeddings)) {
    return null;
  }

  if (response.embeddings.length === 1 && expectedCount > 1) {
    return null;
  }

  if (response.embeddings.length !== expectedCount) {
    throw new RagError(
      RAG_ERROR_CODES.EMBEDDING_ERROR,
      `Gemini batch embedding count mismatch: expected ${expectedCount}, received ${response.embeddings.length}.`,
      { statusCode: 502 }
    );
  }

  const vectors = [];
  let dim = expectedDimensions;
  for (const item of response.embeddings) {
    const vec = validateSingleVectorValues(item?.values, dim);
    if (dim === null) {
      dim = vec.length;
    }
    vectors.push(vec);
  }
  return vectors;
}

/**
 * Calls the shared Gemini client to generate embedding vector(s) for a string or batch of strings.
 * Forwards AbortSignal and configured outputDimensionality when supported by the underlying Gemini SDK.
 *
 * @param {object} genAI - Shared Gemini client.
 * @param {string} modelName - Configured embedding model name.
 * @param {string | string[]} contents - Single text or batch of texts to embed.
 * @param {string} taskType - Gemini embedding task type hint.
 * @param {AbortSignal} signal - Cancellation signal for timeout control.
 * @param {number | null} [outputDimensionality=null] - Configured output embedding dimensions.
 * @returns {Promise<unknown>} Raw SDK response.
 */
async function callGeminiEmbed(
  genAI,
  modelName,
  contents,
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
      contents,
      config,
    };
    return genAI.models.embedContent(request);
  }

  if (typeof genAI.getGenerativeModel === 'function') {
    const text = Array.isArray(contents) ? contents[0] : contents;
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

  const response = await runWithEmbeddingConcurrencyLimit(
    () =>
      executeWithRetry(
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
        'embedding',
        options.retryOptions
      ),
    options.maxConcurrent ?? MAX_EMBED_CONCURRENCY
  );

  return extractAndValidateVector(response, config.embeddingDimensions);
}

/**
 * Generates embedding vectors for document chunks during ingestion.
 * - Reuses pre-embedded chunk vectors (`chunk.embedding`) when valid.
 * - Deduplicates identical texts within the batch and uses a bounded TTL cache for retries.
 * - Sends controlled sub-batches (<= 20 chunks) under a shared concurrency limit.
 *
 * @param {Array<string | { content?: string, text?: string, embedding?: number[] }>} chunks - Texts or chunk objects.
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
  const usePersistentCache = !options.dependencies?.genAI && options.useCache !== false;
  const subBatchMaxChunks =
    Number.isInteger(options.subBatchSize) && options.subBatchSize > 0
      ? Math.min(options.subBatchSize, MAX_EMBED_SUB_BATCH_CHUNKS)
      : MAX_EMBED_SUB_BATCH_CHUNKS;

  const vectors = new Array(normalizedTexts.length);
  let expectedLength = config.embeddingDimensions;

  const inCallTextToIndices = new Map();
  const pendingUniqueItems = [];

  for (let i = 0; i < normalizedTexts.length; i += 1) {
    const item = chunks[i];
    if (item && typeof item === 'object' && Array.isArray(item.embedding) && item.embedding.length > 0) {
      const preEmbedded = validateSingleVectorValues(item.embedding, expectedLength);
      if (expectedLength === null) {
        expectedLength = preEmbedded.length;
      }
      vectors[i] = preEmbedded.slice();
      continue;
    }

    const text = normalizedTexts[i];
    const cacheKey = buildEmbeddingCacheKey(config.embeddingModel, expectedLength, text);

    if (usePersistentCache) {
      const cached = getCachedEmbedding(cacheKey, expectedLength);
      if (cached) {
        if (expectedLength === null) {
          expectedLength = cached.length;
        }
        vectors[i] = cached;
        continue;
      }
    }

    if (inCallTextToIndices.has(text)) {
      inCallTextToIndices.get(text).push(i);
    } else {
      inCallTextToIndices.set(text, [i]);
      pendingUniqueItems.push({ text, cacheKey });
    }
  }

  const supportsBatchEmbed = Boolean(
    genAI.models && typeof genAI.models.embedContent === 'function'
  );
  const maxConcurrent = options.maxConcurrent ?? MAX_EMBED_CONCURRENCY;

  let cursor = 0;
  while (cursor < pendingUniqueItems.length) {
    const subBatch = [];
    let subBatchChars = 0;

    if (!supportsBatchEmbed) {
      subBatch.push(pendingUniqueItems[cursor]);
      cursor += 1;
    } else {
      while (cursor < pendingUniqueItems.length && subBatch.length < subBatchMaxChunks) {
        const candidate = pendingUniqueItems[cursor];
        if (subBatch.length > 0 && subBatchChars + candidate.text.length > MAX_EMBED_SUB_BATCH_CHARS) {
          break;
        }
        subBatch.push(candidate);
        subBatchChars += candidate.text.length;
        cursor += 1;
      }
    }

    const subBatchTexts = subBatch.map((entry) => entry.text);
    const requestContents =
      supportsBatchEmbed && subBatchTexts.length > 1 ? subBatchTexts : subBatchTexts[0];

    const response = await runWithEmbeddingConcurrencyLimit(
      () =>
        executeWithRetry(
          (signal) =>
            callGeminiEmbed(
              genAI,
              config.embeddingModel,
              requestContents,
              'RETRIEVAL_DOCUMENT',
              signal,
              config.embeddingDimensions
            ),
          config.maxRetries,
          config.requestTimeoutMs,
          'embedding',
          options.retryOptions
        ),
      maxConcurrent
    );

    let subBatchVectors = null;
    if (supportsBatchEmbed && subBatchTexts.length > 1) {
      subBatchVectors = extractBatchVectors(response, subBatchTexts.length, expectedLength);
    }

    if (!subBatchVectors) {
      const firstVector = extractAndValidateVector(response, expectedLength);
      if (expectedLength === null) {
        expectedLength = firstVector.length;
      }
      subBatchVectors = [firstVector];

      for (let j = 1; j < subBatchTexts.length; j += 1) {
        const singleResp = await runWithEmbeddingConcurrencyLimit(
          () =>
            executeWithRetry(
              (signal) =>
                callGeminiEmbed(
                  genAI,
                  config.embeddingModel,
                  subBatchTexts[j],
                  'RETRIEVAL_DOCUMENT',
                  signal,
                  config.embeddingDimensions
                ),
              config.maxRetries,
              config.requestTimeoutMs,
              'embedding',
              options.retryOptions
            ),
          maxConcurrent
        );
        const vec = extractAndValidateVector(singleResp, expectedLength);
        subBatchVectors.push(vec);
      }
    } else if (expectedLength === null && subBatchVectors[0]) {
      expectedLength = subBatchVectors[0].length;
    }

    for (let j = 0; j < subBatch.length; j += 1) {
      const { text, cacheKey } = subBatch[j];
      const vec = subBatchVectors[j];
      if (usePersistentCache) {
        setCachedEmbedding(cacheKey, vec);
      }
      const targetIndices = inCallTextToIndices.get(text) || [];
      for (const idx of targetIndices) {
        vectors[idx] = vec.slice();
      }
    }
  }

  return vectors;
}

module.exports = {
  MAX_EMBED_TEXT_CHARS,
  MAX_EMBED_BATCH_CHUNKS,
  MAX_EMBED_SUB_BATCH_CHUNKS,
  MAX_EMBED_SUB_BATCH_CHARS,
  MAX_EMBED_BATCH_TOTAL_CHARS,
  MAX_EMBED_CONCURRENCY,
  embedQuery,
  embedChunks,
  extractAndValidateVector,
  executeWithRetry,
  clearEmbeddingCache,
};
