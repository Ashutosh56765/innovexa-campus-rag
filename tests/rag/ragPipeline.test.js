'use strict';

const { ensureTestEnv, buildUnitVector, TEST_IDS } = require('../../fixtures/fixtureBuilder');
ensureTestEnv();

const { describe, it, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const {
  embedQuery,
  embedChunks,
  executeWithRetry,
  clearEmbeddingCache,
  MAX_EMBED_SUB_BATCH_CHUNKS,
  MAX_EMBED_SUB_BATCH_CHARS,
  MAX_EMBED_CONCURRENCY,
} = require('../../../server/services/rag/embeddings');
const {
  RagError,
  RAG_ERROR_CODES,
  parseRetryDelayMs,
  classifyProviderError,
} = require('../../../server/services/rag/errors');
const {
  buildVectorSearchFilter,
  isAuthorizedChunk,
  retrieveAuthorizedChunks,
} = require('../../../server/services/rag/retrieval');
const {
  generateGroundedAnswer,
  INSUFFICIENT_INFORMATION_ANSWER,
} = require('../../../server/services/rag/generator');
const { mapRagError } = require('../../../server/utils/ragErrorMapper');
const { countTokens } = require('../../../server/utils/tokenCounter');
const { genAI } = require('../../../server/config/gemini');

const VECTOR_3072 = buildUnitVector(5, 3072);

const BASE_RAG_CONFIG = Object.freeze({
  embeddingModel: 'gemini-embedding-001',
  generationModel: 'gemini-3.5-flash-lite',
  embeddingDimensions: 3072,
  vectorIndexName: 'campus_document_chunks_vector_index',
  vectorField: 'embedding',
  topK: 6,
  numCandidates: 60,
  maxContextTokens: 4000,
  minRelevanceScore: 0.5,
  requestTimeoutMs: 2000,
  maxRetries: 2,
});

describe('Member 5 RAG & Gemini Pipeline Verification', () => {
  afterEach(() => {
    clearEmbeddingCache();
    mock.restoreAll();
  });

  it('validates 3072-dimensional embeddings, fails closed on dimension mismatch, and forwards gemini-embedding-001', async () => {
    let seenModel = '';
    let seenDimensions = null;
    const mockGenAI = {
      models: {
        embedContent: async ({ model, config }) => {
          seenModel = model;
          seenDimensions = config.outputDimensionality;
          return { embeddings: [{ values: VECTOR_3072 }] };
        },
      },
    };

    const queryVec = await embedQuery('When do exams start?', {
      config: BASE_RAG_CONFIG,
      dependencies: { genAI: mockGenAI },
    });
    assert.equal(seenModel, 'gemini-embedding-001');
    assert.equal(seenDimensions, 3072);
    assert.equal(queryVec.length, 3072);

    // Wrong dimensions must reject cleanly
    const badDimsGenAI = {
      models: {
        embedContent: async () => ({ embeddings: [{ values: [0.1, 0.2, 0.3] }] }),
      },
    };
    await assert.rejects(
      () => embedQuery('Test mismatch', { config: BASE_RAG_CONFIG, dependencies: { genAI: badDimsGenAI } }),
      (err) => err instanceof RagError && err.code === RAG_ERROR_CODES.EMBEDDING_ERROR && err.statusCode === 500
    );
  });

  it('batches chunks safely within sub-batch limits, skips pre-embedded & duplicate texts, and preserves order', async () => {
    const apiBatches = [];
    const mockGenAI = {
      models: {
        embedContent: async ({ contents }) => {
          assert.ok(Array.isArray(contents));
          assert.ok(contents.length <= MAX_EMBED_SUB_BATCH_CHUNKS);
          const totalChars = contents.reduce((acc, s) => acc + s.length, 0);
          assert.ok(totalChars <= MAX_EMBED_SUB_BATCH_CHARS);
          apiBatches.push(contents);
          return {
            embeddings: contents.map((_, idx) => buildUnitVector(idx + 1, 3072)),
          };
        },
      },
    };

    const preVector = buildUnitVector(99, 3072);
    const items = [
      { content: 'Pre-embedded chunk', embedding: preVector },
      { content: 'Repeated paragraph across sections.' },
      { content: 'Repeated paragraph across sections.' },
      ...Array.from({ length: 24 }, (_, idx) => ({ content: `Unique chunk body #${idx + 1}` })),
    ];

    const result = await embedChunks(items, {
      config: BASE_RAG_CONFIG,
      dependencies: { genAI: mockGenAI },
    });

    assert.equal(result.length, 27);
    assert.deepEqual(result[0], preVector);
    assert.deepEqual(result[1], result[2]);
    // 25 unique non-preembedded texts -> sub-batched into 20 + 5
    assert.equal(apiBatches.length, 2);
    assert.equal(apiBatches[0].length, 20);
    assert.equal(apiBatches[1].length, 5);
    assert.ok(result.every((vec) => Array.isArray(vec) && vec.length === 3072));
  });

  it('limits concurrent embedding calls to MAX_EMBED_CONCURRENCY (2)', async () => {
    assert.equal(MAX_EMBED_CONCURRENCY, 2);
    let inFlight = 0;
    let maxObserved = 0;

    const mockGenAI = {
      models: {
        embedContent: async () => {
          inFlight += 1;
          maxObserved = Math.max(maxObserved, inFlight);
          await new Promise((r) => setTimeout(r, 25));
          inFlight -= 1;
          return { embeddings: [{ values: VECTOR_3072 }] };
        },
      },
    };

    await Promise.all([
      embedChunks([{ content: 'A' }], { config: BASE_RAG_CONFIG, dependencies: { genAI: mockGenAI } }),
      embedChunks([{ content: 'B' }], { config: BASE_RAG_CONFIG, dependencies: { genAI: mockGenAI } }),
      embedChunks([{ content: 'C' }], { config: BASE_RAG_CONFIG, dependencies: { genAI: mockGenAI } }),
      embedChunks([{ content: 'D' }], { config: BASE_RAG_CONFIG, dependencies: { genAI: mockGenAI } }),
    ]);

    assert.ok(maxObserved <= 2, `Expected max 2 concurrent embed calls, got ${maxObserved}`);
  });

  it('parses Retry-After & RetryInfo hints, retries temporary 429 & transient 5xx with bounded jitter, and exhausts properly', async () => {
    assert.equal(parseRetryDelayMs({ headers: { 'retry-after': '3' } }), 3000);
    assert.equal(parseRetryDelayMs(new Error('got status: 429. {"details":[{"retryDelay":"2.5s"}]}')), 2500);
    assert.equal(parseRetryDelayMs(new Error('Rate limit hit, please retry in 1.2s')), 1200);

    // 429 temporary rate limit succeeds on 2nd attempt
    let attempts429 = 0;
    const recovered = await executeWithRetry(
      async () => {
        attempts429 += 1;
        if (attempts429 === 1) {
          const err = new Error('Resource exhausted RPM {"details":[{"retryDelay":"0.01s"}]}');
          err.status = 429;
          throw err;
        }
        return 'ok-after-429';
      },
      2,
      500,
      'embedding',
      { baseDelayMs: 5, maxBackoffMs: 20, maxProviderDelayMs: 100, randomFn: () => 0.5 }
    );
    assert.equal(recovered, 'ok-after-429');
    assert.equal(attempts429, 2);

    // Transient 503 retries and recovers
    let attempts503 = 0;
    const recovered503 = await executeWithRetry(
      async () => {
        attempts503 += 1;
        if (attempts503 === 1) {
          const err = new Error('503 Service Unavailable');
          err.status = 503;
          throw err;
        }
        return 'ok-after-503';
      },
      2,
      500,
      'embedding',
      { baseDelayMs: 5, maxBackoffMs: 20, randomFn: () => 0.2 }
    );
    assert.equal(recovered503, 'ok-after-503');
    assert.equal(attempts503, 2);

    // Retry exhaustion returns RAG_RATE_LIMIT_ERROR without infinite loop
    let exhaustedAttempts = 0;
    await assert.rejects(
      () =>
        executeWithRetry(
          async () => {
            exhaustedAttempts += 1;
            const err = new Error('429 Too Many Requests RPM limit reached');
            err.status = 429;
            throw err;
          },
          2,
          500,
          'embedding',
          { baseDelayMs: 2, maxBackoffMs: 5, randomFn: () => 0 }
        ),
      (err) => err instanceof RagError && err.code === RAG_ERROR_CODES.RATE_LIMIT_ERROR && err.statusCode === 429
    );
    assert.equal(exhaustedAttempts, 3);
  });

  it('does zero retries on permanent auth (401/403), exhausted billing quota, or permanent 404/400 errors and maps safely', async () => {
    for (const [errFactory, expectedCode, expectedStatus] of [
      [() => Object.assign(new Error('API_KEY_INVALID for AIzaFakeSecretKey1234567890'), { status: 401 }), RAG_ERROR_CODES.AUTH_ERROR, 502],
      [() => Object.assign(new Error('You exceeded your current quota, please check your plan and billing details.'), { status: 429 }), RAG_ERROR_CODES.QUOTA_EXHAUSTED, 429],
      [() => Object.assign(new Error('models/missing not found'), { status: 404 }), RAG_ERROR_CODES.EMBEDDING_ERROR, 502],
      [() => Object.assign(new Error('INVALID_ARGUMENT'), { status: 400 }), RAG_ERROR_CODES.EMBEDDING_ERROR, 502],
    ]) {
      let calls = 0;
      let caught = null;
      try {
        await executeWithRetry(
          async () => {
            calls += 1;
            throw errFactory();
          },
          3,
          500,
          'embedding',
          { baseDelayMs: 5, maxBackoffMs: 20 }
        );
      } catch (err) {
        caught = err;
      }

      assert.equal(calls, 1, `Expected 0 retries for ${expectedCode}`);
      assert.ok(caught instanceof RagError);
      assert.equal(caught.code, expectedCode);
      assert.equal(caught.statusCode, expectedStatus);
      assert.equal(caught.message.includes('AIzaFakeSecretKey'), false);

      const mapped = mapRagError(caught);
      assert.equal(mapped.statusCode, expectedStatus);
      assert.equal(mapped.code, expectedCode);
      assert.equal(mapped.message.includes('AIza'), false);
    }

    // Classification check retains generic rate limit distinguishability
    const classified = classifyProviderError(Object.assign(new Error('429 per minute RPM exceeded'), { status: 429 }), 'embedding');
    assert.equal(classified.code, RAG_ERROR_CODES.RATE_LIMIT_ERROR);
    assert.equal(classified.retryable, true);
  });

  it('caches live token counts and retries transient 429/5xx safely in tokenCounter', async () => {
    let sdkCalls = 0;
    const origCount = genAI.models.countTokens;
    mock.method(genAI.models, 'countTokens', async ({ contents }) => {
      sdkCalls += 1;
      if (sdkCalls === 1) {
        const err = new Error('429 rate limit');
        err.status = 429;
        throw err;
      }
      return { totalTokens: contents.split(/\s+/).length };
    });

    try {
      const uniqueText = `Member5 unique cached token text ${Date.now()}`;
      const first = await countTokens(uniqueText, { maxRetries: 1, timeoutMs: 2000 });
      const second = await countTokens(uniqueText, { maxRetries: 1, timeoutMs: 2000 });
      assert.equal(first, 6);
      assert.equal(second, 6);
      assert.equal(sdkCalls, 2); // 1 transient 429 + 1 success, then cached hit!
    } finally {
      genAI.models.countTokens = origCount;
    }

    // Permanent 400 API key invalid error maps cleanly without leaking details
    const mockBadClient = {
      models: {
        countTokens: async () => {
          const err = new Error('API_KEY_INVALID AIzaSecretShouldNeverLeak12345');
          err.status = 400;
          throw err;
        },
      },
    };
    await assert.rejects(
      () => countTokens('hello campus', { client: mockBadClient, maxRetries: 0 }),
      (err) => err.statusCode === 502 && err.code === 'GEMINI_AUTH_ERROR' && !err.message.includes('AIza')
    );
  });

  it('enforces owner/role Atlas $vectorSearch pre-filters, drops unauthorized chunks, and handles missing Atlas index cleanly', async () => {
    const filterAll = buildVectorSearchFilter(TEST_IDS.studentA, {});
    assert.ok(Array.isArray(filterAll.$or));
    assert.equal(filterAll.$or[0].documentType.$eq, 'official');
    assert.equal(filterAll.$or[1].$and[1].ownerId.$eq, TEST_IDS.studentA);

    const leakedPersonal = {
      _id: 'c1',
      documentId: TEST_IDS.docPersonalB1,
      documentName: 'Other_Student_Notes.txt',
      documentType: 'personal',
      ownerId: TEST_IDS.studentB,
      category: 'other',
      pageNumber: null,
      content: 'Private notes',
      score: 0.95,
    };
    assert.equal(isAuthorizedChunk(leakedPersonal, TEST_IDS.studentA, {}), false);

    // Missing Atlas Vector Search index or Mongo aggregation failure -> 502 RAG_RETRIEVAL_ERROR
    const brokenChunkModel = {
      aggregate: async () => {
        throw new Error('PlanExecutor error during aggregation :: caused by :: index not found');
      },
    };
    await assert.rejects(
      () =>
        retrieveAuthorizedChunks(
          {
            queryVector: VECTOR_3072,
            ownerId: TEST_IDS.studentA,
            role: 'student',
          },
          {
            config: BASE_RAG_CONFIG,
            dependencies: { DocumentChunk: brokenChunkModel },
          }
        ),
      (err) => err instanceof RagError && err.code === RAG_ERROR_CODES.RETRIEVAL_ERROR && err.statusCode === 502
    );
  });

  it('generates grounded answers with verified citations (preserving null pageNumber) and handles insufficient context', async () => {
    const mockGenAI = {
      models: {
        embedContent: async () => ({ embeddings: [{ values: VECTOR_3072 }] }),
        generateContent: async () => ({
          text: JSON.stringify({
            sufficient: true,
            answer: 'Minimum required attendance is 75%, per the campus handbook.',
            usedSources: [1, 99], // 99 is out-of-range hallucinated source index -> must be ignored!
          }),
        }),
      },
    };

    const mockChunkModel = {
      aggregate: async () => [
        {
          _id: 'c-official',
          documentId: TEST_IDS.docOfficial1,
          documentName: 'Campus_Attendance.docx',
          documentType: 'official',
          ownerId: null,
          category: 'handbook',
          pageNumber: null,
          sectionTitle: 'Attendance Rule',
          chunkIndex: 0,
          content: 'Minimum required attendance is 75%.',
          score: 0.92,
        },
      ],
    };

    const grounded = await generateGroundedAnswer(
      {
        question: 'What is the attendance policy?',
        ownerId: TEST_IDS.studentA,
        role: 'student',
      },
      {
        config: BASE_RAG_CONFIG,
        dependencies: { genAI: mockGenAI, DocumentChunk: mockChunkModel },
      }
    );

    assert.equal(grounded.grounded, true);
    assert.equal(grounded.citations.length, 1);
    assert.equal(grounded.citations[0].documentName, 'Campus_Attendance.docx');
    assert.equal(grounded.citations[0].pageNumber, null);
    assert.equal(grounded.citations[0].sectionTitle, 'Attendance Rule');

    // Empty retrieval returns standard insufficient information fallback
    const emptyChunkModel = { aggregate: async () => [] };
    const noMatch = await generateGroundedAnswer(
      {
        question: 'What is the cafeteria menu?',
        ownerId: TEST_IDS.studentA,
        role: 'student',
      },
      {
        config: BASE_RAG_CONFIG,
        dependencies: { genAI: mockGenAI, DocumentChunk: emptyChunkModel },
      }
    );

    assert.equal(noMatch.grounded, false);
    assert.equal(noMatch.answer, INSUFFICIENT_INFORMATION_ANSWER);
    assert.deepEqual(noMatch.citations, []);
  });
});
