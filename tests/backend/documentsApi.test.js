'use strict';

const {
  ensureTestEnv,
  startHttpServer,
  sendJsonRequest,
  sendMultipartRequest,
  buildPdfFixture,
  buildDocxFixture,
  buildTxtFixture,
  buildUnitVector,
  TEST_IDS,
  deterministicObjectId,
} = require('../fixtures/fixtureBuilder');
ensureTestEnv();

const { describe, it, before, after, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const mongoose = require('../../server/node_modules/mongoose');
const app = require('../../server/app');
const Document = require('../../server/models/Document');
const DocumentChunk = require('../../server/models/DocumentChunk');
const { signAccessToken } = require('../../server/utils/jwt');
const { resolveUploadDir } = require('../../server/middleware/uploadMiddleware');
const {
  configureTokenizer,
  resetTokenizer,
  resolveTokenizer,
} = require('../../server/services/documentProcessing/tokenizerAdapter');
const ragService = require('../../server/services/rag');

describe('Member 5 Backend API — Documents Upload, Listing, Ownership & Deletion', () => {
  let serverHandle;
  let baseUrl;
  let studentToken;
  let otherStudentToken;
  let staffToken;
  let adminToken;
  let uploadDir;
  let originalTokenizer = null;

  before(async () => {
    try {
      originalTokenizer = resolveTokenizer();
    } catch {
      originalTokenizer = null;
    }
    uploadDir = resolveUploadDir();
    studentToken = signAccessToken({ id: TEST_IDS.studentA, role: 'student' });
    otherStudentToken = signAccessToken({ id: TEST_IDS.studentB, role: 'student' });
    staffToken = signAccessToken({ id: TEST_IDS.staffUser, role: 'staff' });
    adminToken = signAccessToken({ id: TEST_IDS.adminUser, role: 'admin' });
    serverHandle = await startHttpServer(app);
    baseUrl = serverHandle.baseUrl;
  });

  after(async () => {
    await serverHandle.close();
  });

  afterEach(() => {
    mock.restoreAll();
    if (originalTokenizer) {
      configureTokenizer(originalTokenizer);
    } else {
      resetTokenizer();
    }
    const leftover = fs.readdirSync(uploadDir).filter((name) => name !== '.gitkeep');
    assert.deepEqual(leftover, [], `Expected clean upload staging dir, found: ${leftover.join(', ')}`);
  });

  function mockEmbeddingAndPersistence(store) {
    configureTokenizer(async (text) => Math.max(1, String(text).split(/\s+/).length));
    mock.method(ragService, 'embedChunks', async (chunks) =>
      chunks.map((_, idx) => buildUnitVector(idx + 1, 3072))
    );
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
      const payload = isArrayCall ? docs[0] : docs;
      const docInstance = new Document(payload);
      await docInstance.validate();
      const record = {
        ...docInstance.toObject(),
        _id: docInstance._id,
        uploadedAt: new Date('2026-12-10T10:00:00.000Z'),
        updatedAt: new Date('2026-12-10T10:00:00.000Z'),
      };
      store.documents.push(record);
      return isArrayCall ? [record] : record;
    });

    mock.method(DocumentChunk, 'deleteMany', async () => ({ deletedCount: 0 }));
    mock.method(Document, 'deleteOne', async () => ({ deletedCount: 0 }));

    mock.method(DocumentChunk, 'insertMany', async (chunkDocs) => {
      const validated = [];
      for (const item of chunkDocs) {
        const model = new DocumentChunk(item);
        await model.validate();
        validated.push(model.toObject());
      }
      store.chunks.push(...validated);
      return validated;
    });
  }

  it('supports backward-compatible single-file PDF, DOCX, and TXT uploads with accurate page metadata and ownership', async () => {
    const store = { documents: [], chunks: [] };
    mockEmbeddingAndPersistence(store);

    // 1. Official PDF by staff
    const pdfRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: staffToken,
      fieldName: 'file',
      fields: { documentType: 'official', category: 'handbook', title: 'Campus Handbook' },
      files: [
        {
          fieldName: 'file',
          filename: 'handbook.pdf',
          mimeType: 'application/pdf',
          buffer: buildPdfFixture('Students need 75 percent minimum attendance.'),
        },
      ],
    });
    assert.equal(pdfRes.status, 201);
    assert.equal(pdfRes.json.success, true);
    assert.equal(pdfRes.json.data.documentName, 'Campus Handbook');
    assert.equal(pdfRes.json.data.documentType, 'official');
    assert.equal(pdfRes.json.data.pageCount, 1);
    assert.equal(pdfRes.json.data.status, 'indexed');
    assert.equal(store.documents[0].ownerId, null);

    // 2. Personal DOCX by student
    const docxRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal', category: 'syllabus' },
      files: [
        {
          fieldName: 'file',
          filename: 'notes.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer: buildDocxFixture('Module 1', 'Database normalization up to BCNF.'),
        },
      ],
    });
    assert.equal(docxRes.status, 201);
    assert.equal(docxRes.json.data.documentType, 'personal');
    assert.equal(docxRes.json.data.pageCount, null);
    assert.equal(String(store.documents[1].ownerId), TEST_IDS.studentA);
    assert.equal(store.chunks.some((c) => c.pageNumber === null), true);

    // 3. Official TXT by admin
    const txtRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: adminToken,
      fieldName: 'file',
      fields: { documentType: 'official', category: 'circular' },
      files: [
        {
          fieldName: 'file',
          filename: 'circular.txt',
          mimeType: 'text/plain',
          buffer: buildTxtFixture('Exam form submission closes on December 20.'),
        },
      ],
    });
    assert.equal(txtRes.status, 201);
    assert.equal(txtRes.json.data.documentType, 'official');
    assert.equal(txtRes.json.data.pageCount, null);
  });

  it('rejects missing files, oversized files (>10 MB), invalid extensions/signatures, empty files, and unauthorized official uploads', async () => {
    mock.method(Document, 'create', async () => {
      throw new Error('Must not persist invalid uploads');
    });

    // Missing file
    const missing = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fields: { documentType: 'personal' },
      files: [],
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error.code, 'FILE_REQUIRED');

    // Empty 0-byte TXT
    const emptyRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal' },
      files: [{ fieldName: 'file', filename: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }],
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.json.error.code, 'EMPTY_FILE');

    // Spoofed PDF signature
    const fakePdf = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal' },
      files: [{ fieldName: 'file', filename: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') }],
    });
    assert.equal(fakePdf.status, 400);
    assert.equal(fakePdf.json.error.code, 'INVALID_FILE_SIGNATURE');

    // Unsupported extension
    const unsupported = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal' },
      files: [{ fieldName: 'file', filename: 'script.js', mimeType: 'application/javascript', buffer: Buffer.from('console.log(1)') }],
    });
    assert.equal(unsupported.status, 400);
    assert.equal(unsupported.json.error.code, 'INVALID_FILE_TYPE');

    // Oversized file (> 10 MB -> 413)
    const oversizedBuf = Buffer.alloc(10 * 1024 * 1024 + 64, 0x61);
    const oversized = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal' },
      files: [{ fieldName: 'file', filename: 'huge.txt', mimeType: 'text/plain', buffer: oversizedBuf }],
    });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.json.error.code, 'FILE_TOO_LARGE');

    // Student cannot upload official document
    const forbiddenOfficial = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'official' },
      files: [{ fieldName: 'file', filename: 'notice.txt', mimeType: 'text/plain', buffer: buildTxtFixture('Fake official notice') }],
    });
    assert.equal(forbiddenOfficial.status, 403);
    assert.equal(forbiddenOfficial.json.error.code, 'FORBIDDEN');
  });

  it('accepts 10 valid files in a single batch upload and rejects 11 files cleanly', async () => {
    const store = { documents: [], chunks: [] };
    mockEmbeddingAndPersistence(store);

    const tenFiles = Array.from({ length: 10 }, (_, idx) => ({
      filename: `note_${idx + 1}.txt`,
      mimeType: 'text/plain',
      buffer: buildTxtFixture(`Campus note item number ${idx + 1}.`),
    }));

    const res10 = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'files',
      fields: { documentType: 'personal', category: 'other' },
      files: tenFiles,
    });
    assert.equal(res10.status, 201);
    assert.equal(res10.json.success, true);
    assert.equal(res10.json.data.summary.total, 10);
    assert.equal(res10.json.data.summary.succeeded, 10);
    assert.equal(res10.json.data.summary.failed, 0);
    assert.equal(store.documents.length, 10);

    const elevenFiles = [
      ...tenFiles,
      {
        filename: 'note_11.txt',
        mimeType: 'text/plain',
        buffer: buildTxtFixture('11th file must be rejected.'),
      },
    ];
    const res11 = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'files',
      fields: { documentType: 'personal', category: 'other' },
      files: elevenFiles,
    });
    assert.equal(res11.status, 400);
    assert.equal(res11.json.error.code, 'TOO_MANY_FILES');
    assert.equal(store.documents.length, 10);
  });

  it('returns 207 Multi-Status on mixed valid/invalid batch without duplicating succeeded files, and rolls back failed chunk writes', async () => {
    const store = { documents: [], chunks: [] };
    mockEmbeddingAndPersistence(store);

    const partialRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'files',
      fields: { documentType: 'personal', category: 'other' },
      files: [
        { filename: 'valid_a.txt', mimeType: 'text/plain', buffer: buildTxtFixture('Valid study material A') },
        { filename: 'spoofed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf header') },
        { filename: 'bad_type.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2') },
      ],
    });

    assert.equal(partialRes.status, 207);
    assert.equal(partialRes.json.success, true);
    assert.equal(partialRes.json.data.summary.total, 3);
    assert.equal(partialRes.json.data.summary.succeeded, 1);
    assert.equal(partialRes.json.data.summary.failed, 2);
    assert.equal(partialRes.json.data.results[0].status, 'indexed');
    assert.equal(partialRes.json.data.results[1].status, 'failed');
    assert.equal(partialRes.json.data.results[1].error.code, 'INVALID_FILE_SIGNATURE');
    assert.equal(partialRes.json.data.results[2].status, 'failed');
    assert.equal(partialRes.json.data.results[2].error.code, 'INVALID_FILE_TYPE');
    assert.equal(store.documents.length, 1);

    // Chunk persistence failure triggers rollback of orphaned Document
    mock.restoreAll();
    const docDeletes = [];
    const chunkDeletes = [];
    configureTokenizer(async () => 5);
    mock.method(ragService, 'embedChunks', async (chunks) => chunks.map(() => buildUnitVector(2, 3072)));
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
      const payload = isArrayCall ? docs[0] : docs;
      const record = {
        ...payload,
        _id: deterministicObjectId('rollback-doc'),
        uploadedAt: new Date(),
        updatedAt: new Date(),
      };
      return isArrayCall ? [record] : record;
    });
    mock.method(DocumentChunk, 'insertMany', async () => {
      throw new Error('Simulated chunk write error');
    });
    mock.method(DocumentChunk, 'deleteMany', async (q) => {
      chunkDeletes.push(String(q.documentId));
      return { deletedCount: 0 };
    });
    mock.method(Document, 'deleteOne', async (q) => {
      docDeletes.push(String(q._id));
      return { deletedCount: 1 };
    });

    const rollbackRes = await sendMultipartRequest(baseUrl, '/api/documents', {
      token: studentToken,
      fieldName: 'file',
      fields: { documentType: 'personal' },
      files: [{ fieldName: 'file', filename: 'rollback.txt', mimeType: 'text/plain', buffer: buildTxtFixture('Rollback text') }],
    });
    assert.equal(rollbackRes.status, 500);
    assert.deepEqual(chunkDeletes, [deterministicObjectId('rollback-doc')]);
    assert.deepEqual(docDeletes, [deterministicObjectId('rollback-doc')]);
  });

  it('enforces ownership filters on GET /api/documents and authorization checks on DELETE /api/documents/:id', async () => {
    let capturedFilter = null;
    mock.method(Document, 'find', (filter) => {
      capturedFilter = filter;
      return {
        select: () => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({
                lean: async () => [
                  {
                    _id: TEST_IDS.docOfficial1,
                    documentName: 'Official_Guide.pdf',
                    category: 'handbook',
                    mimeType: 'application/pdf',
                    fileSizeBytes: 1024,
                    pageCount: 2,
                    chunkCount: 3,
                    status: 'indexed',
                    documentType: 'official',
                    ownerId: null,
                    uploadedBy: TEST_IDS.staffUser,
                    uploadedAt: new Date(),
                    updatedAt: new Date(),
                  },
                ],
              }),
            }),
          }),
        }),
      };
    });
    mock.method(Document, 'countDocuments', async () => 1);

    const listAll = await sendJsonRequest(baseUrl, '/api/documents?page=1&limit=10&category=handbook', {
      token: studentToken,
    });
    assert.equal(listAll.status, 200);
    assert.equal(listAll.json.data.documents.length, 1);
    assert.equal(listAll.json.data.pagination.totalItems, 1);
    assert.equal(capturedFilter.category, 'handbook');
    assert.equal(capturedFilter.$or[0].documentType, 'official');
    assert.equal(String(capturedFilter.$or[1].ownerId), TEST_IDS.studentA);

    // Invalid query params rejected
    const badPage = await sendJsonRequest(baseUrl, '/api/documents?page=0&limit=500', {
      token: studentToken,
    });
    assert.equal(badPage.status, 400);

    // Delete checks
    const records = new Map([
      [TEST_IDS.docPersonalA1, { _id: TEST_IDS.docPersonalA1, documentType: 'personal', ownerId: TEST_IDS.studentA }],
      [TEST_IDS.docOfficial1, { _id: TEST_IDS.docOfficial1, documentType: 'official', ownerId: null }],
    ]);

    mock.method(Document, 'findById', (id) => ({
      select: () => ({
        lean: async () => records.get(String(id)) || null,
      }),
    }));
    mock.method(mongoose, 'startSession', async () => ({
      startTransaction() {},
      inTransaction() {
        return false;
      },
      async commitTransaction() {},
      async abortTransaction() {},
      async endSession() {},
    }));
    mock.method(DocumentChunk, 'deleteMany', async () => ({ deletedCount: 4 }));
    mock.method(Document, 'findOneAndDelete', async (filter) => {
      const target = records.get(String(filter._id));
      if (!target) return null;
      records.delete(String(filter._id));
      return target;
    });

    // Invalid ObjectId
    const invalidId = await sendJsonRequest(baseUrl, '/api/documents/not-a-valid-id', {
      method: 'DELETE',
      token: studentToken,
    });
    assert.equal(invalidId.status, 400);
    assert.equal(invalidId.json.error.code, 'VALIDATION_ERROR');

    // Cross-user student delete -> 403
    const crossDelete = await sendJsonRequest(baseUrl, `/api/documents/${TEST_IDS.docPersonalA1}`, {
      method: 'DELETE',
      token: otherStudentToken,
    });
    assert.equal(crossDelete.status, 403);

    // Student cannot delete official document -> 403
    const studentOfficialDel = await sendJsonRequest(baseUrl, `/api/documents/${TEST_IDS.docOfficial1}`, {
      method: 'DELETE',
      token: studentToken,
    });
    assert.equal(studentOfficialDel.status, 403);

    // Owner deletes personal doc -> 200
    const ownerDel = await sendJsonRequest(baseUrl, `/api/documents/${TEST_IDS.docPersonalA1}`, {
      method: 'DELETE',
      token: studentToken,
    });
    assert.equal(ownerDel.status, 200);
    assert.equal(ownerDel.json.data.deletedChunksCount, 4);

    // Staff deletes official doc -> 200
    const staffDel = await sendJsonRequest(baseUrl, `/api/documents/${TEST_IDS.docOfficial1}`, {
      method: 'DELETE',
      token: staffToken,
    });
    assert.equal(staffDel.status, 200);

    // Non-existent doc -> 404
    const notFoundDel = await sendJsonRequest(baseUrl, `/api/documents/${TEST_IDS.missingDocId}`, {
      method: 'DELETE',
      token: studentToken,
    });
    assert.equal(notFoundDel.status, 404);
  });
});
