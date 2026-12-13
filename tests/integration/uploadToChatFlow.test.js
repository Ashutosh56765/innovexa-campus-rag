'use strict';

const {
  ensureTestEnv,
  startHttpServer,
  sendJsonRequest,
  sendMultipartRequest,
  buildPdfFixture,
  buildTxtFixture,
  buildUnitVector,
  TEST_IDS,
} = require('../fixtures/fixtureBuilder');
ensureTestEnv();

const { describe, it, before, after, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const mongoose = require('../../server/node_modules/mongoose');
const app = require('../../server/app');
const User = require('../../server/models/User');
const Document = require('../../server/models/Document');
const DocumentChunk = require('../../server/models/DocumentChunk');
const { genAI } = require('../../server/config/gemini');
const { resolveUploadDir } = require('../../server/middleware/uploadMiddleware');
const {
  configureTokenizer,
  resetTokenizer,
  resolveTokenizer,
} = require('../../server/services/documentProcessing/tokenizerAdapter');
const { RagError, RAG_ERROR_CODES } = require('../../server/services/rag');

describe('Member 5 Integration — Upload -> Ownership Listing -> Isolated Chat Citations -> Retry -> Delete', () => {
  let serverHandle;
  let baseUrl;
  let uploadDir;
  let originalTokenizer = null;

  before(async () => {
    try {
      originalTokenizer = resolveTokenizer();
    } catch {
      originalTokenizer = null;
    }
    uploadDir = resolveUploadDir();
    serverHandle = await startHttpServer(app);
    baseUrl = serverHandle.baseUrl;
  });

  after(async () => {
    await serverHandle.close();
  });

  afterEach(() => {
    mock.restoreAll();
    delete genAI.models.embedContent;
    delete genAI.models.generateContent;
    if (originalTokenizer) {
      configureTokenizer(originalTokenizer);
    } else {
      resetTokenizer();
    }
    const leftover = fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep');
    assert.deepEqual(leftover, []);
  });

  it('executes full multi-user flow without cross-user leakage, duplicates on retry, or orphaned chunks', async () => {
    const db = {
      users: [],
      documents: [],
      chunks: [],
    };

    // Seed one staff account (staff accounts cannot be created via public /register)
    const staffModel = new User({
      _id: TEST_IDS.staffUser,
      name: 'Registrar Staff',
      email: 'registrar@campus.edu',
      passwordHash: 'StaffSecure#2026',
      role: 'staff',
    });
    await User.schema.s.hooks.execPre('save', staffModel, []);
    db.users.push(staffModel);

    // Stateful User mocks
    mock.method(User, 'findOne', (query) => {
      const found = db.users.find((u) => u.email === query.email) || null;
      return {
        select: (proj) => {
          if (proj === '+passwordHash') {
            return Promise.resolve(found);
          }
          return {
            lean: async () => (found ? { _id: found._id } : null),
          };
        },
      };
    });

    mock.method(User, 'create', async (payload) => {
      const userDoc = new User(payload);
      await userDoc.validate();
      await User.schema.s.hooks.execPre('save', userDoc, []);
      db.users.push(userDoc);
      return userDoc;
    });

    mock.method(User, 'findById', async (id) =>
      db.users.find((u) => String(u._id) === String(id)) || null
    );

    // Stateful Document & DocumentChunk mocks
    mock.method(mongoose, 'startSession', async () => ({
      startTransaction() {},
      inTransaction() {
        return false;
      },
      async commitTransaction() {},
      async abortTransaction() {},
      async endSession() {},
    }));

    mock.method(Document, 'create', async (docs) => {
      const isArrayCall = Array.isArray(docs);
      const item = isArrayCall ? docs[0] : docs;
      const model = new Document(item);
      await model.validate();
      const saved = {
        ...model.toObject(),
        _id: model._id,
        uploadedAt: new Date(),
        updatedAt: new Date(),
      };
      db.documents.push(saved);
      return isArrayCall ? [saved] : saved;
    });

    mock.method(Document, 'deleteOne', async (q) => {
      const idx = db.documents.findIndex((d) => String(d._id) === String(q._id));
      if (idx !== -1) db.documents.splice(idx, 1);
      return { deletedCount: idx !== -1 ? 1 : 0 };
    });

    mock.method(DocumentChunk, 'insertMany', async (chunkDocs) => {
      const inserted = [];
      for (const c of chunkDocs) {
        const chunkModel = new DocumentChunk(c);
        await chunkModel.validate();
        const obj = chunkModel.toObject();
        db.chunks.push(obj);
        inserted.push(obj);
      }
      return inserted;
    });

    const matchesFilter = (doc, filter) => {
      if (filter.category && doc.category !== filter.category) return false;
      if (filter.documentType) {
        if (doc.documentType !== filter.documentType) return false;
        if (filter.ownerId && String(doc.ownerId) !== String(filter.ownerId)) return false;
        return true;
      }
      if (Array.isArray(filter.$or)) {
        return filter.$or.some(
          (branch) =>
            (branch.documentType === 'official' && doc.documentType === 'official') ||
            (branch.documentType === 'personal' &&
              doc.documentType === 'personal' &&
              String(doc.ownerId) === String(branch.ownerId))
        );
      }
      return true;
    };

    mock.method(Document, 'find', (filter) => {
      const matching = db.documents.filter((d) => matchesFilter(d, filter));
      return {
        select: () => ({
          sort: () => ({
            skip: (s) => ({
              limit: (l) => ({
                lean: async () => matching.slice(s, s + l),
              }),
            }),
          }),
        }),
      };
    });

    mock.method(Document, 'countDocuments', async (filter) =>
      db.documents.filter((d) => matchesFilter(d, filter)).length
    );

    mock.method(Document, 'findById', (id) => ({
      select: () => ({
        lean: async () => db.documents.find((d) => String(d._id) === String(id)) || null,
      }),
    }));

    mock.method(DocumentChunk, 'deleteMany', async ({ documentId }) => {
      const before = db.chunks.length;
      db.chunks = db.chunks.filter((c) => String(c.documentId) !== String(documentId));
      return { deletedCount: before - db.chunks.length };
    });

    mock.method(Document, 'findOneAndDelete', async (filter) => {
      const idx = db.documents.findIndex((d) => String(d._id) === String(filter._id));
      if (idx === -1) return null;
      const [removed] = db.documents.splice(idx, 1);
      return removed;
    });

    // Stateful Gemini & Vector Search mocks honoring $vectorSearch ownership pre-filter
    let failSecondBatchFileWith429 = false;
    configureTokenizer(async (text) => Math.max(1, String(text).split(/\s+/).length));

    genAI.models.embedContent = async ({ contents }) => {
      const list = Array.isArray(contents) ? contents : [contents];
      if (failSecondBatchFileWith429 && list.some((t) => t.includes('RETRY_ME_429'))) {
        const rateErr = new RagError(
          RAG_ERROR_CODES.RATE_LIMIT_ERROR,
          'Gemini embedding request was temporarily rate-limited.',
          { statusCode: 429, retryable: false }
        );
        throw rateErr;
      }
      return {
        embeddings: list.map((_, idx) => ({ values: buildUnitVector(idx + 10, 3072) })),
      };
    };

    genAI.models.generateContent = async ({ contents }) => {
      const hasSecretPersonal = String(contents).includes('ALICE_SECRET_STUDY_NOTE');
      return {
        text: JSON.stringify({
          sufficient: true,
          answer: hasSecretPersonal
            ? 'Your personal notes specify ALGO-202 and campus attendance is 75%.'
            : 'Official campus attendance minimum is 75%.',
          usedSources: [1],
        }),
      };
    };

    mock.method(DocumentChunk, 'aggregate', async (pipeline) => {
      const vs = pipeline[0].$vectorSearch;
      const filter = vs.filter;

      const evalClause = (chunk, clause) => {
        if (clause.documentType) return chunk.documentType === clause.documentType.$eq;
        if (clause.ownerId) return String(chunk.ownerId) === String(clause.ownerId.$eq);
        if (clause.category) return chunk.category === clause.category.$eq;
        if (clause.documentId) return clause.documentId.$in.map(String).includes(String(chunk.documentId));
        if (clause.$and) return clause.$and.every((sub) => evalClause(chunk, sub));
        if (clause.$or) return clause.$or.some((sub) => evalClause(chunk, sub));
        return true;
      };

      return db.chunks
        .filter((c) => evalClause(c, filter))
        .slice(0, vs.limit)
        .map((c) => ({ ...c, score: 0.91 }));
    });

    // 1. Register Student A and Student B; login Staff
    const regA = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Alice Student', email: 'alice@campus.edu', password: 'AlicePassword1!' },
    });
    assert.equal(regA.status, 201);
    const aliceToken = regA.json.data.token;

    const regB = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Bob Student', email: 'bob@campus.edu', password: 'BobPassword1!' },
    });
    assert.equal(regB.status, 201);
    const bobToken = regB.json.data.token;

    const staffLogin = await sendJsonRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'registrar@campus.edu', password: 'StaffSecure#2026' },
    });
    assert.equal(staffLogin.status, 200);
    const staffToken = staffLogin.json.data.token;

    // 2. Staff uploads official document
    const officialUpload = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: staffToken,
      fieldName: 'file',
      fields: { documentType: 'official', category: 'handbook' },
      files: [
        {
          fieldName: 'file',
          filename: 'Official_Handbook.pdf',
          mimeType: 'application/pdf',
          buffer: buildPdfFixture('Official campus attendance minimum is 75 percent.'),
        },
      ],
    });
    assert.equal(officialUpload.status, 201);
    const officialDocId = officialUpload.json.data.documentId;

    // 3. Alice uploads 2-file batch where file 2 hits 429 rate-limit -> partial 207
    failSecondBatchFileWith429 = true;
    const partialBatch = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: aliceToken,
      fieldName: 'files',
      fields: { documentType: 'personal', category: 'syllabus' },
      files: [
        {
          filename: 'alice_notes.txt',
          mimeType: 'text/plain',
          buffer: buildTxtFixture('ALICE_SECRET_STUDY_NOTE: ALGO-202 exam room is Hall B.'),
        },
        {
          filename: 'alice_retry.txt',
          mimeType: 'text/plain',
          buffer: buildTxtFixture('RETRY_ME_429: Graph theory homework due Monday.'),
        },
      ],
    });
    assert.equal(partialBatch.status, 207);
    assert.equal(partialBatch.json.data.summary.succeeded, 1);
    assert.equal(partialBatch.json.data.summary.failed, 1);
    assert.equal(partialBatch.json.data.results[1].error.code, 'RAG_RATE_LIMIT_ERROR');
    assert.equal(db.documents.length, 2); // Official + alice_notes (no partial/duplicate row for failed file)
    const aliceDocId = partialBatch.json.data.results[0].document.documentId;

    // 4. Retry ONLY the failed file when rate limit clears -> no duplicate of alice_notes.txt
    failSecondBatchFileWith429 = false;
    const retryRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: aliceToken,
      fieldName: 'file',
      fields: { documentType: 'personal', category: 'syllabus' },
      files: [
        {
          fieldName: 'file',
          filename: 'alice_retry.txt',
          mimeType: 'text/plain',
          buffer: buildTxtFixture('RETRY_ME_429: Graph theory homework due Monday.'),
        },
      ],
    });
    assert.equal(retryRes.status, 201);
    assert.equal(db.documents.length, 3);

    // 5. Ownership isolation on GET /api/documents
    const aliceList = await sendJsonRequest(baseUrl, '/api/documents', { token: aliceToken });
    assert.equal(aliceList.status, 200);
    assert.equal(aliceList.json.data.documents.length, 3);

    const bobList = await sendJsonRequest(baseUrl, '/api/documents', { token: bobToken });
    assert.equal(bobList.status, 200);
    assert.equal(bobList.json.data.documents.length, 1);
    assert.equal(bobList.json.data.documents[0].id, officialDocId);

    // 6. Chat grounding & cross-user RAG isolation
    const aliceChat = await sendJsonRequest(baseUrl, '/api/chat', {
      method: 'POST',
      token: aliceToken,
      body: {
        question: 'Where is my ALGO-202 room?',
        filters: { documentType: 'personal' },
      },
    });
    assert.equal(aliceChat.status, 200);
    assert.equal(aliceChat.json.data.grounded, true);
    assert.match(aliceChat.json.data.answer, /ALGO-202/);
    assert.equal(aliceChat.json.data.citations[0].documentName, 'alice_notes.txt');

    const bobChatPersonal = await sendJsonRequest(baseUrl, '/api/chat', {
      method: 'POST',
      token: bobToken,
      body: {
        question: 'What is in Alice secret note?',
        filters: { documentType: 'personal', documentIds: [aliceDocId] },
      },
    });
    assert.equal(bobChatPersonal.status, 200);
    assert.equal(bobChatPersonal.json.data.grounded, false);
    assert.deepEqual(bobChatPersonal.json.data.citations, []);

    // 7. Cross-user delete blocked; owner delete succeeds & removes chunks
    const bobDeleteAlice = await sendJsonRequest(baseUrl, `/api/documents/${aliceDocId}`, {
      method: 'DELETE',
      token: bobToken,
    });
    assert.equal(bobDeleteAlice.status, 403);

    const aliceDeleteOwn = await sendJsonRequest(baseUrl, `/api/documents/${aliceDocId}`, {
      method: 'DELETE',
      token: aliceToken,
    });
    assert.equal(aliceDeleteOwn.status, 200);
    assert.equal(db.documents.some((d) => String(d._id) === aliceDocId), false);
    assert.equal(db.chunks.some((c) => String(c.documentId) === aliceDocId), false);
  });
});
