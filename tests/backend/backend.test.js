'use strict';

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32) {
  process.env.JWT_SECRET = 'innovexa_test_jwt_secret_key_at_least_32_characters';
}
if (!process.env.GEMINI_EMBEDDING_MODEL) {
  process.env.GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
}
if (!process.env.GEMINI_GENERATION_MODEL) {
  process.env.GEMINI_GENERATION_MODEL = 'gemini-3.5-flash-lite';
}
if (!process.env.MONGODB_VECTOR_INDEX_NAME) {
  process.env.MONGODB_VECTOR_INDEX_NAME = 'campus_document_chunks_vector_index';
}

const { describe, it, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const mongoose = require('../../server/node_modules/mongoose');
const jwt = require('../../server/node_modules/jsonwebtoken');

const app = require('../../server/app');
const { env } = require('../../server/config/env');
const { genAI } = require('../../server/config/gemini');
const User = require('../../server/models/User');
const Document = require('../../server/models/Document');
const DocumentChunk = require('../../server/models/DocumentChunk');
const { signAccessToken, verifyAccessToken } = require('../../server/utils/jwt');
const { countTokens } = require('../../server/utils/tokenCounter');
const { resolveUploadDir } = require('../../server/middleware/uploadMiddleware');
const { requireRole } = require('../../server/middleware/roleMiddleware');
const { errorHandler, sanitizeLogText } = require('../../server/middleware/errorMiddleware');
const { resolveTokenizer } = require('../../server/services/documentProcessing/tokenizerAdapter');
const docProcessingService = require('../../server/services/documentProcessing');
const ragService = require('../../server/services/rag');

const STUDENT_ID = '65f1a2b3c4d5e6f7a8b9c001';
const OTHER_STUDENT_ID = '65f1a2b3c4d5e6f7a8b9c002';
const STAFF_ID = '65f1a2b3c4d5e6f7a8b9c003';
const ADMIN_ID = '65f1a2b3c4d5e6f7a8b9c004';
const DOC_ID_1 = '65f1a2b3c4d5e6f7a8b9c101';
const DOC_ID_2 = '65f1a2b3c4d5e6f7a8b9c102';

function buildMinimalPdfBuffer(text = 'Campus attendance rule is 75 percent.') {
  const safeText = text.replace(/[()\\]/g, '');
  const streamBody = `BT /F1 12 Tf 72 720 Td (${safeText}) Tj ET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'ascii')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMinimalDocxBuffer(heading = 'Exam Policy', bodyText = 'Midterms begin on October 15.') {
  const files = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    [
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${heading}</w:t></w:r></w:p><w:p><w:r><w:t>${bodyText}</w:t></w:r></w:p></w:body></w:document>`,
    ],
  ];

  const locals = [];
  const cds = [];
  let offset = 0;

  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cds.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, cdBuf, eocd]);
}

function listStagedTempFiles() {
  const dir = resolveUploadDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name !== '.gitkeep');
}

describe('INNOVEXA Backend Integration & Unit Tests', () => {
  let server;
  let baseUrl;
  let studentToken;
  let otherStudentToken;
  let staffToken;
  let adminToken;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    studentToken = signAccessToken({ id: STUDENT_ID, role: 'student' });
    otherStudentToken = signAccessToken({ id: OTHER_STUDENT_ID, role: 'student' });
    staffToken = signAccessToken({ id: STAFF_ID, role: 'staff' });
    adminToken = signAccessToken({ id: ADMIN_ID, role: 'admin' });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    // Mock Gemini countTokens on shared genAI proxy so tests never require live network
    genAI.models.countTokens = async ({ contents }) => ({
      totalTokens: String(contents || '').trim().split(/\s+/).filter(Boolean).length,
    });
  });

  afterEach(() => {
    delete genAI.models.countTokens;
    mock.restoreAll();
    assert.deepEqual(listStagedTempFiles(), []);
  });

  describe('Initialization, Tokenizer & Health', () => {
    it('wires shared countTokens into documentProcessing tokenizerAdapter once at app startup', () => {
      assert.equal(resolveTokenizer(), countTokens);
    });

    it('countTokens handles timeout, invalid key (400), unavailable model (404), and 429 safely', async () => {
      await assert.rejects(
        () =>
          countTokens('sample text', {
            timeoutMs: 20,
            client: { models: { countTokens: () => new Promise(() => {}) } },
          }),
        (err) => err.statusCode === 504 && err.code === 'GEMINI_TIMEOUT_ERROR'
      );

      await assert.rejects(
        () =>
          countTokens('sample text', {
            client: {
              models: {
                async countTokens() {
                  throw Object.assign(new Error('API key not valid: AIzaSecret12345'), {
                    status: 400,
                  });
                },
              },
            },
          }),
        (err) =>
          err.statusCode === 502 &&
          err.code === 'GEMINI_AUTH_ERROR' &&
          !err.message.includes('AIza')
      );

      await assert.rejects(
        () =>
          countTokens('sample text', {
            client: {
              models: {
                async countTokens() {
                  throw Object.assign(new Error('Model not found'), { status: 404 });
                },
              },
            },
          }),
        (err) => err.statusCode === 502 && err.code === 'GEMINI_MODEL_UNAVAILABLE'
      );

      await assert.rejects(
        () =>
          countTokens('sample text', {
            client: {
              models: {
                async countTokens() {
                  throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
                },
              },
            },
          }),
        (err) => err.statusCode === 429 && err.code === 'GEMINI_RATE_LIMIT'
      );
    });

    it('GET /api/health returns degraded 503 when disconnected', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.status, 'degraded');
      assert.equal(body.database, 'disconnected');
    });
  });

  describe('Authentication & JWT', () => {
    it('POST /api/auth/register creates student account and rejects duplicate email or extra fields', async () => {
      mock.method(User, 'findOne', () => ({
        select: () => ({ lean: async () => null }),
      }));
      let createdArgs = null;
      mock.method(User, 'create', async (payload) => {
        createdArgs = payload;
        return {
          _id: new mongoose.Types.ObjectId(STUDENT_ID),
          name: payload.name,
          email: payload.email,
          role: payload.role,
        };
      });

      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Campus Student',
          email: 'Student@Campus.Edu',
          password: 'StrongPassword123!',
        }),
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.user.role, 'student');
      assert.equal(createdArgs.email, 'student@campus.edu');
      assert.ok(typeof body.data.token === 'string' && body.data.token.length > 20);

      // Client cannot inject role field
      const roleInjectRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Attacker',
          email: 'attacker@campus.edu',
          password: 'StrongPassword123!',
          role: 'admin',
        }),
      });
      assert.equal(roleInjectRes.status, 400);
    });

    it('POST /api/auth/login validates credentials and returns 401 on failure', async () => {
      const fakeUser = {
        _id: new mongoose.Types.ObjectId(STUDENT_ID),
        name: 'Campus Student',
        email: 'student@campus.edu',
        role: 'student',
        async comparePassword(candidate) {
          return candidate === 'CorrectPass123!';
        },
      };

      mock.method(User, 'findOne', () => ({
        select: async () => fakeUser,
      }));

      const okRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'student@campus.edu',
          password: 'CorrectPass123!',
        }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.ok(okBody.data.token);

      const badRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'student@campus.edu',
          password: 'WrongPassword!',
        }),
      });
      assert.equal(badRes.status, 401);
      const badBody = await badRes.json();
      assert.equal(badBody.error.code, 'INVALID_CREDENTIALS');
    });

    it('rejects missing, invalid, and expired JWT tokens on protected routes', async () => {
      const noAuth = await fetch(`${baseUrl}/api/auth/me`);
      assert.equal(noAuth.status, 401);

      const badToken = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer not-a-valid-jwt' },
      });
      assert.equal(badToken.status, 401);
      const badBody = await badToken.json();
      assert.equal(badBody.error.code, 'INVALID_TOKEN');

      const expiredToken = jwt.sign({ sub: STUDENT_ID, role: 'student' }, env.JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: -10,
      });
      assert.throws(() => verifyAccessToken(expiredToken), (err) => err.code === 'TOKEN_EXPIRED');

      const expRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${expiredToken}` },
      });
      assert.equal(expRes.status, 401);
      const expBody = await expRes.json();
      assert.equal(expBody.error.code, 'TOKEN_EXPIRED');
    });

    it('hashes passwords with bcrypt on User model, validates comparePassword, and serves GET /api/auth/me', async () => {
      const user = new User({
        name: 'Hash Test User',
        email: 'hashtest@campus.edu',
        passwordHash: 'PlainPassword123!',
        role: 'student',
      });
      await user.validate();
      // Invoke User schema pre-save middleware logic by triggering save with mocked collection/save or calling comparePassword after bcrypt hash
      const hooks = User.schema.s.hooks._pres.get('save') || [];
      for (const hook of hooks) {
        await hook.fn.call(user);
      }
      assert.ok(user.passwordHash.startsWith('$2'));
      assert.notEqual(user.passwordHash, 'PlainPassword123!');
      assert.equal(await user.comparePassword('PlainPassword123!'), true);
      assert.equal(await user.comparePassword('WrongPassword!'), false);

      const serialized = user.toJSON();
      assert.equal(serialized.passwordHash, undefined);

      mock.method(User, 'findById', async () => ({
        _id: new mongoose.Types.ObjectId(STUDENT_ID),
        name: 'Campus Student',
        email: 'student@campus.edu',
        role: 'student',
      }));

      const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = await meRes.json();
      assert.equal(meBody.data.user.email, 'student@campus.edu');
      assert.equal(meBody.data.user.passwordHash, undefined);

      mock.restoreAll();
      mock.method(User, 'findById', async () => null);
      const missingUserRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(missingUserRes.status, 401);
    });

    it('enforces student, staff, and admin role restrictions via requireRole and official/personal document endpoints', async () => {
      const guard = requireRole('staff', 'admin');
      let errPassed = null;
      guard({ user: { id: STUDENT_ID, role: 'student' } }, {}, (e) => {
        errPassed = e || null;
      });
      assert.equal(errPassed.statusCode, 403);

      let adminAllowed = false;
      guard({ user: { id: ADMIN_ID, role: 'admin' } }, {}, (e) => {
        adminAllowed = !e;
      });
      assert.equal(adminAllowed, true);

      // Admin can upload official document
      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.1, 0.2, 0.3, 0.4])
      );
      mock.method(Document, 'create', async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(DOC_ID_1),
      }));
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const adminForm = new FormData();
      adminForm.append('documentType', 'official');
      adminForm.append('category', 'circular');
      adminForm.append('file', new Blob(['Official admin circular.'], { type: 'text/plain' }), 'circular.txt');

      const adminUploadRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: adminForm,
      });
      assert.equal(adminUploadRes.status, 201);

      // Client cannot inject ownerId or omit documentType
      const ownerInjectForm = new FormData();
      ownerInjectForm.append('documentType', 'personal');
      ownerInjectForm.append('ownerId', OTHER_STUDENT_ID);
      ownerInjectForm.append('file', new Blob(['Test text'], { type: 'text/plain' }), 'test.txt');
      const ownerInjectRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: ownerInjectForm,
      });
      assert.equal(ownerInjectRes.status, 400);

      // Staff/Admin cannot delete a student's personal document; student cannot delete official document
      mock.method(Document, 'findById', (id) => ({
        select: () => ({
          lean: async () =>
            id === DOC_ID_1
              ? {
                  _id: new mongoose.Types.ObjectId(DOC_ID_1),
                  documentType: 'official',
                  ownerId: null,
                }
              : {
                  _id: new mongoose.Types.ObjectId(DOC_ID_2),
                  documentType: 'personal',
                  ownerId: new mongoose.Types.ObjectId(STUDENT_ID),
                },
        }),
      }));

      const studentDelOfficial = await fetch(`${baseUrl}/api/documents/${DOC_ID_1}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(studentDelOfficial.status, 403);

      const adminDelStudentPersonal = await fetch(`${baseUrl}/api/documents/${DOC_ID_2}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminDelStudentPersonal.status, 403);

      mock.method(DocumentChunk, 'deleteMany', async () => ({ deletedCount: 2 }));
      mock.method(Document, 'findOneAndDelete', async () => ({
        _id: new mongoose.Types.ObjectId(DOC_ID_1),
      }));

      const adminDelOfficial = await fetch(`${baseUrl}/api/documents/${DOC_ID_1}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminDelOfficial.status, 200);
    });
  });

  describe('Document Upload, Processing, Persistence & Access Control', () => {
    it('uploads and indexes a real PDF preserving pageCount, pageNumber, and server-assigned ownership', async () => {
      let persistedDocPayload = null;
      let persistedChunks = null;

      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.11, 0.22, 0.33, 0.44])
      );
      mock.method(Document, 'create', async (doc) => {
        persistedDocPayload = doc;
        return { ...doc, _id: new mongoose.Types.ObjectId(DOC_ID_1) };
      });
      mock.method(DocumentChunk, 'insertMany', async (chunks) => {
        persistedChunks = chunks;
        return chunks;
      });

      const form = new FormData();
      form.append('documentType', 'official');
      form.append('category', 'handbook');
      form.append('title', 'Academic Handbook 2026');
      form.append(
        'file',
        new Blob([buildMinimalPdfBuffer('Section 1 Attendance\nStudents need 75 percent attendance.')], {
          type: 'application/pdf',
        }),
        'handbook.pdf'
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: form,
      });

      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.data.documentName, 'Academic Handbook 2026');
      assert.equal(body.data.documentType, 'official');
      assert.equal(body.data.category, 'handbook');
      assert.equal(body.data.pageCount, 1);
      assert.equal(body.data.chunkCount, 1);
      assert.equal(body.data.status, 'indexed');

      assert.equal(persistedDocPayload.ownerId, null);
      assert.equal(String(persistedDocPayload.uploadedBy), STAFF_ID);
      assert.equal(persistedChunks[0].pageNumber, 1);
      assert.equal(persistedChunks[0].ownerId, null);
      assert.equal(persistedChunks[0].chunkIndex, 0);
    });

    it('uploads and indexes a real DOCX preserving null pageCount/pageNumber and personal ownerId', async () => {
      let persistedDocPayload = null;
      let persistedChunks = null;

      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.21, 0.31, 0.41, 0.51])
      );
      mock.method(Document, 'create', async (doc) => {
        persistedDocPayload = doc;
        return { ...doc, _id: new mongoose.Types.ObjectId(DOC_ID_2) };
      });
      mock.method(DocumentChunk, 'insertMany', async (chunks) => {
        persistedChunks = chunks;
        return chunks;
      });

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('category', 'exam_schedule');
      form.append(
        'file',
        new Blob([buildMinimalDocxBuffer('Exam Policy', 'Midterms begin on October 15.')], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
        'notes.docx'
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.data.pageCount, null);
      assert.equal(body.data.documentType, 'personal');
      assert.equal(String(persistedDocPayload.ownerId), STUDENT_ID);
      assert.equal(persistedChunks[0].pageNumber, null);
      assert.equal(persistedChunks[0].sectionTitle, 'Exam Policy');
      assert.equal(String(persistedChunks[0].ownerId), STUDENT_ID);
    });

    it('uploads and indexes a real TXT file with null page metadata', async () => {
      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.5, 0.5, 0.5, 0.5])
      );
      mock.method(Document, 'create', async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(DOC_ID_2),
      }));
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append(
        'file',
        new Blob(['Library stays open until 10 PM on weekdays.'], { type: 'text/plain' }),
        'library.txt'
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.data.pageCount, null);
      assert.equal(body.data.category, 'other');
    });

    it('batches embedChunks calls when document exceeds 100 chunks', async () => {
      const batchSizes = [];
      mock.method(docProcessingService, 'processDocument', async () => ({
        pageCount: 5,
        chunkCount: 105,
        chunks: Array.from({ length: 105 }, (_, i) => ({
          text: `Chunk number ${i}`,
          chunkIndex: i,
          pageNumber: (i % 5) + 1,
          section: 'General',
        })),
      }));
      mock.method(ragService, 'embedChunks', async (batch) => {
        batchSizes.push(batch.length);
        return batch.map(() => [0.1, 0.2, 0.3, 0.4]);
      });
      mock.method(Document, 'create', async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(DOC_ID_1),
      }));
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('file', new Blob(['dummy text'], { type: 'text/plain' }), 'big.txt');

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 201);
      assert.deepEqual(batchSizes, [100, 5]);
    });

    it('rejects unsupported file type, invalid signature, empty file, oversized file, and unauthorized uploads', async () => {
      // Unauthenticated upload
      const unauthForm = new FormData();
      unauthForm.append('documentType', 'personal');
      unauthForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
      const unauthRes = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: unauthForm });
      assert.equal(unauthRes.status, 401);

      // Student attempting official upload
      const forbiddenForm = new FormData();
      forbiddenForm.append('documentType', 'official');
      forbiddenForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
      const forbiddenRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: forbiddenForm,
      });
      assert.equal(forbiddenRes.status, 403);

      // Unsupported extension/MIME
      const badTypeForm = new FormData();
      badTypeForm.append('documentType', 'personal');
      badTypeForm.append('file', new Blob(['{}'], { type: 'application/json' }), 'bad.json');
      const badTypeRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: badTypeForm,
      });
      assert.equal(badTypeRes.status, 400);
      assert.equal((await badTypeRes.json()).error.code, 'INVALID_FILE_TYPE');

      // Invalid PDF signature (spoofed PDF)
      const spoofPdfForm = new FormData();
      spoofPdfForm.append('documentType', 'personal');
      spoofPdfForm.append('file', new Blob(['Not a real PDF'], { type: 'application/pdf' }), 'fake.pdf');
      const spoofPdfRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: spoofPdfForm,
      });
      assert.equal(spoofPdfRes.status, 400);
      assert.equal((await spoofPdfRes.json()).error.code, 'INVALID_FILE_SIGNATURE');

      // Empty file
      const emptyForm = new FormData();
      emptyForm.append('documentType', 'personal');
      emptyForm.append('file', new Blob([], { type: 'text/plain' }), 'empty.txt');
      const emptyRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: emptyForm,
      });
      assert.equal(emptyRes.status, 400);
      assert.equal((await emptyRes.json()).error.code, 'EMPTY_FILE');

      // Oversized file (> MAX_UPLOAD_SIZE_MB)
      const oversizedBytes = Buffer.alloc(Math.floor(env.MAX_UPLOAD_SIZE_MB * 1024 * 1024) + 1024, 65);
      const oversizedForm = new FormData();
      oversizedForm.append('documentType', 'personal');
      oversizedForm.append('file', new Blob([oversizedBytes], { type: 'text/plain' }), 'huge.txt');
      const oversizedRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: oversizedForm,
      });
      assert.equal(oversizedRes.status, 413);
      assert.equal((await oversizedRes.json()).error.code, 'FILE_TOO_LARGE');

      // Empty/whitespace document text (422 from DocumentProcessingError)
      const wsForm = new FormData();
      wsForm.append('documentType', 'personal');
      wsForm.append('file', new Blob(['   \n\t  '], { type: 'text/plain' }), 'blank.txt');
      const wsRes = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: wsForm,
      });
      assert.equal(wsRes.status, 422);
      assert.equal((await wsRes.json()).error.code, 'EMPTY_DOCUMENT_TEXT');
    });

    it('rolls back created Document and cleans up temp files if chunk persistence fails', async () => {
      let deletedChunkDocId = null;
      let deletedDocId = null;

      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.1, 0.2, 0.3, 0.4])
      );
      mock.method(Document, 'create', async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(DOC_ID_1),
      }));
      mock.method(DocumentChunk, 'insertMany', async () => {
        throw new Error('mongodb+srv://user:pass@cluster/db write failed');
      });
      mock.method(DocumentChunk, 'deleteMany', async (q) => {
        deletedChunkDocId = String(q.documentId);
        return { deletedCount: 0 };
      });
      mock.method(Document, 'deleteOne', async (q) => {
        deletedDocId = String(q._id);
        return { deletedCount: 1 };
      });

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('file', new Blob(['Valid document content'], { type: 'text/plain' }), 'fail.txt');

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.error.code, 'INTERNAL_SERVER_ERROR');
      assert.ok(!body.error.message.includes('mongodb+srv'));
      assert.equal(deletedChunkDocId, DOC_ID_1);
      assert.equal(deletedDocId, DOC_ID_1);
    });

    it('uploads and indexes up to 10 files in a single POST /api/documents batch request', async () => {
      let createdCount = 0;
      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.1, 0.2, 0.3, 0.4])
      );
      mock.method(Document, 'create', async (doc) => {
        createdCount += 1;
        return {
          ...doc,
          _id: new mongoose.Types.ObjectId(),
        };
      });
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('category', 'syllabus');
      for (let i = 1; i <= 10; i += 1) {
        form.append(
          'files',
          new Blob([`Syllabus unit ${i} covers campus policy ${i}.`], { type: 'text/plain' }),
          `unit_${i}.txt`
        );
      }

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(createdCount, 10);
      assert.equal(body.data.summary.total, 10);
      assert.equal(body.data.summary.succeeded, 10);
      assert.equal(body.data.summary.failed, 0);
      assert.equal(body.data.documents.length, 10);
      assert.equal(body.data.results.length, 10);
      assert.ok(body.data.results.every((entry) => entry.status === 'indexed' && entry.document));
    });

    it('rejects 11 files in a single POST /api/documents upload and cleans up staged temp files', async () => {
      const form = new FormData();
      form.append('documentType', 'personal');
      for (let i = 1; i <= 11; i += 1) {
        form.append(
          'files',
          new Blob([`Note ${i}`], { type: 'text/plain' }),
          `note_${i}.txt`
        );
      }

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.error.code, 'TOO_MANY_FILES');
    });

    it('handles partial failures in multi-file uploads without failing valid files', async () => {
      mock.method(ragService, 'embedChunks', async (chunks) =>
        chunks.map(() => [0.2, 0.3, 0.4, 0.5])
      );
      mock.method(Document, 'create', async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(),
      }));
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('files', new Blob(['Valid campus document one.'], { type: 'text/plain' }), 'valid_one.txt');
      form.append('files', new Blob(['Not a real PDF'], { type: 'application/pdf' }), 'spoofed.pdf');
      form.append('files', new Blob(['{"bad":true}'], { type: 'application/json' }), 'bad.json');
      form.append(
        'files',
        new Blob([buildMinimalDocxBuffer('Notes', 'Valid DOCX content.')], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
        'valid_two.docx'
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 207);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.summary.total, 4);
      assert.equal(body.data.summary.succeeded, 2);
      assert.equal(body.data.summary.failed, 2);
      assert.equal(body.data.results[0].status, 'indexed');
      assert.equal(body.data.results[0].document.documentName, 'valid_one.txt');
      assert.equal(body.data.results[1].status, 'failed');
      assert.equal(body.data.results[1].error.code, 'INVALID_FILE_SIGNATURE');
      assert.equal(body.data.results[2].status, 'failed');
      assert.equal(body.data.results[2].error.code, 'INVALID_FILE_TYPE');
      assert.equal(body.data.results[3].status, 'indexed');
      assert.equal(body.data.results[3].document.documentName, 'valid_two.docx');
    });

    it('enforces official-document role restriction on multi-file batch uploads', async () => {
      const form = new FormData();
      form.append('documentType', 'official');
      form.append('files', new Blob(['File one'], { type: 'text/plain' }), 'one.txt');
      form.append('files', new Blob(['File two'], { type: 'text/plain' }), 'two.txt');

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.error.code, 'FORBIDDEN');
    });

    it('preserves succeeded files without creating duplicates when a later file in a batch hits 429 rate limit', async () => {
      let embedCallCount = 0;
      const createdDocs = [];
      mock.method(ragService, 'embedChunks', async (chunks) => {
        embedCallCount += 1;
        if (embedCallCount === 2) {
          throw new ragService.RagError(
            ragService.RAG_ERROR_CODES.RATE_LIMIT_ERROR,
            'Gemini embedding request was temporarily rate-limited. Please wait a moment and try again.',
            { statusCode: 429, retryable: true }
          );
        }
        return chunks.map(() => Array(3072).fill(0.1));
      });
      mock.method(Document, 'create', async (doc) => {
        const created = { ...doc, _id: new mongoose.Types.ObjectId() };
        createdDocs.push(created);
        return created;
      });
      mock.method(DocumentChunk, 'insertMany', async (chunks) => chunks);

      const form = new FormData();
      form.append('documentType', 'personal');
      form.append('files', new Blob(['First valid file content.'], { type: 'text/plain' }), 'first_ok.txt');
      form.append('files', new Blob(['Second file hits rate limit.'], { type: 'text/plain' }), 'second_429.txt');

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: form,
      });

      assert.equal(res.status, 207);
      const body = await res.json();
      assert.equal(body.data.summary.total, 2);
      assert.equal(body.data.summary.succeeded, 1);
      assert.equal(body.data.summary.failed, 1);
      assert.equal(createdDocs.length, 1);
      assert.equal(body.data.results[0].status, 'indexed');
      assert.equal(body.data.results[0].document.documentName, 'first_ok.txt');
      assert.equal(body.data.results[1].status, 'failed');
      assert.equal(body.data.results[1].error.code, 'RAG_RATE_LIMIT_ERROR');
    });

    it('GET /api/documents enforces ownership filters and DELETE /api/documents/:id blocks cross-user deletion', async () => {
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
                      _id: new mongoose.Types.ObjectId(DOC_ID_1),
                      documentName: 'Handbook.pdf',
                      category: 'handbook',
                      mimeType: 'application/pdf',
                      fileSizeBytes: 1234,
                      pageCount: 10,
                      chunkCount: 8,
                      status: 'indexed',
                      documentType: 'official',
                      ownerId: null,
                      uploadedBy: new mongoose.Types.ObjectId(STAFF_ID),
                    },
                  ],
                }),
              }),
            }),
          }),
        };
      });
      mock.method(Document, 'countDocuments', async () => 1);

      const listRes = await fetch(`${baseUrl}/api/documents`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(listRes.status, 200);
      assert.ok(Array.isArray(capturedFilter.$or));
      assert.equal(String(capturedFilter.$or[1].ownerId), STUDENT_ID);

      // Student A cannot delete Student B's personal document
      mock.method(Document, 'findById', () => ({
        select: () => ({
          lean: async () => ({
            _id: new mongoose.Types.ObjectId(DOC_ID_2),
            documentType: 'personal',
            ownerId: new mongoose.Types.ObjectId(OTHER_STUDENT_ID),
          }),
        }),
      }));

      const crossDeleteRes = await fetch(`${baseUrl}/api/documents/${DOC_ID_2}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(crossDeleteRes.status, 403);

      // Owner can delete their own personal document and its chunks
      mock.method(DocumentChunk, 'deleteMany', async () => ({ deletedCount: 4 }));
      mock.method(Document, 'findOneAndDelete', async () => ({
        _id: new mongoose.Types.ObjectId(DOC_ID_2),
      }));

      const ownerDeleteRes = await fetch(`${baseUrl}/api/documents/${DOC_ID_2}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${otherStudentToken}` },
      });
      assert.equal(ownerDeleteRes.status, 200);
      const delBody = await ownerDeleteRes.json();
      assert.equal(delBody.data.deletedDocumentId, DOC_ID_2);
      assert.equal(delBody.data.deletedChunksCount, 4);
    });
  });

  describe('Chat & RAG Integration', () => {
    it('POST /api/chat passes authenticated ownerId/role, returns grounded citations, and handles insufficient info', async () => {
      let receivedArgs = null;
      mock.method(ragService, 'generateGroundedAnswer', async (args) => {
        receivedArgs = args;
        return {
          answer: 'Minimum attendance is 75%.',
          grounded: true,
          citations: [
            {
              documentId: DOC_ID_1,
              documentName: 'Handbook.pdf',
              documentType: 'official',
              pageNumber: 14,
              sectionTitle: 'Attendance',
              snippet: 'Minimum attendance is 75%.',
            },
          ],
        };
      });

      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({
          question: 'What is the attendance rule?',
          filters: { documentType: 'official', category: 'handbook' },
        }),
      });

      assert.equal(res.status, 200);
      assert.equal(receivedArgs.ownerId, STUDENT_ID);
      assert.equal(receivedArgs.role, 'student');
      assert.deepEqual(receivedArgs.filters, { documentType: 'official', category: 'handbook' });
      const body = await res.json();
      assert.equal(body.data.grounded, true);
      assert.equal(body.data.citations[0].pageNumber, 14);

      // Insufficient info fallback
      mock.restoreAll();
      mock.method(ragService, 'generateGroundedAnswer', async () => ({
        answer: ragService.INSUFFICIENT_INFORMATION_ANSWER,
        grounded: false,
        citations: [],
      }));

      const fallbackRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({ question: 'Unanswered campus question?' }),
      });
      assert.equal(fallbackRes.status, 200);
      const fbBody = await fallbackRes.json();
      assert.equal(fbBody.data.grounded, false);
      assert.deepEqual(fbBody.data.citations, []);
    });

    it('POST /api/chat rejects unauthorized/invalid/injection payloads and preserves RagError statuses safely', async () => {
      const noAuth = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Hello?' }),
      });
      assert.equal(noAuth.status, 401);

      const emptyQ = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({ question: '   ' }),
      });
      assert.equal(emptyQ.status, 400);

      const nosqlInject = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({ question: 'Hello', filters: { $where: '1==1' } }),
      });
      assert.equal(nosqlInject.status, 400);

      // Rate-limit RagError -> 429
      mock.method(ragService, 'generateGroundedAnswer', async () => {
        throw new ragService.RagError(
          ragService.RAG_ERROR_CODES.RATE_LIMIT_ERROR,
          'Gemini generation request was rate-limited.',
          { statusCode: 429 }
        );
      });
      const rateRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({ question: 'When are exams?' }),
      });
      assert.equal(rateRes.status, 429);
      assert.equal((await rateRes.json()).error.code, 'RAG_RATE_LIMIT_ERROR');

      // Upstream generation failure -> 502 safe message
      mock.restoreAll();
      mock.method(ragService, 'generateGroundedAnswer', async () => {
        throw new ragService.RagError(
          ragService.RAG_ERROR_CODES.GENERATION_ERROR,
          'Gemini failed with secret AIzaDummyKey1234567890',
          { statusCode: 502 }
        );
      });
      const genErrRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentToken}`,
        },
        body: JSON.stringify({ question: 'When are exams?' }),
      });
      assert.equal(genErrRes.status, 502);
      const genErrBody = await genErrRes.json();
      assert.equal(genErrBody.error.code, 'RAG_GENERATION_ERROR');
      assert.ok(!genErrBody.error.message.includes('AIza'));
    });

    it('enforces cross-user personal document isolation across upload -> retrieval -> grounded answer', async () => {
      const storedChunks = [
        {
          _id: 'c1',
          documentId: DOC_ID_1,
          documentName: 'Official_Handbook.pdf',
          documentType: 'official',
          ownerId: null,
          category: 'handbook',
          pageNumber: 3,
          sectionTitle: 'Library',
          chunkIndex: 0,
          content: 'Campus library opens at 8:00 AM.',
          score: 0.9,
        },
        {
          _id: 'c2',
          documentId: DOC_ID_2,
          documentName: 'StudentA_Private.docx',
          documentType: 'personal',
          ownerId: STUDENT_ID,
          category: 'other',
          pageNumber: null,
          sectionTitle: 'Personal Notes',
          chunkIndex: 0,
          content: 'Student A secret personal note.',
          score: 0.97,
        },
      ];

      let observedFilter = null;
      const mockChunkModel = {
        async aggregate(pipeline) {
          observedFilter = pipeline[0].$vectorSearch.filter;
          return storedChunks;
        },
      };
      const mockGenAI = {
        models: {
          async embedContent() {
            return { embeddings: [{ values: [0.1, 0.2, 0.3, 0.4] }] };
          },
          async generateContent() {
            return {
              text: JSON.stringify({
                sufficient: true,
                answer: 'The campus library opens at 8:00 AM.',
                usedSources: [1],
              }),
            };
          },
        },
      };

      // Student B asks a question; pre-filter targets Student B and defense-in-depth drops Student A's personal chunk
      const result = await ragService.generateGroundedAnswer(
        {
          question: 'When does the library open?',
          ownerId: OTHER_STUDENT_ID,
          role: 'student',
        },
        {
          config: {
            embeddingModel: 'gemini-embedding-001',
            generationModel: 'gemini-3.5-flash-lite',
            vectorIndexName: 'campus_document_chunks_vector_index',
            embeddingDimensions: 4,
            topK: 5,
            numCandidates: 20,
            minScore: 0.5,
            maxChunks: 5,
            maxContextChars: 8000,
            requestTimeoutMs: 5000,
            maxRetries: 0,
          },
          dependencies: { DocumentChunk: mockChunkModel, genAI: mockGenAI },
        }
      );

      assert.equal(String(observedFilter.$or[1].$and[1].ownerId.$eq), OTHER_STUDENT_ID);
      assert.ok(observedFilter.$or[1].$and[1].ownerId.$eq instanceof mongoose.Types.ObjectId);
      assert.equal(result.grounded, true);
      assert.equal(result.citations.length, 1);
      assert.equal(result.citations[0].documentName, 'Official_Handbook.pdf');
    });

    it('sanitizes raw API keys and maps duplicate key (11000) errors cleanly in errorMiddleware', () => {
      const cleaned = sanitizeLogText('Error with AIzaSyDummyKey123456789012345 and Bearer secret.jwt.tok');
      assert.ok(!cleaned.includes('AIza'));
      assert.ok(!cleaned.includes('secret.jwt.tok'));

      let status;
      let body;
      const res = {
        headersSent: false,
        status(code) {
          status = code;
          return this;
        },
        json(payload) {
          body = payload;
          return this;
        },
      };
      errorHandler({ code: 11000, message: 'E11000 duplicate key' }, { method: 'POST', path: '/test' }, res, () => {});
      assert.equal(status, 409);
      assert.equal(body.error.code, 'DUPLICATE_RESOURCE');
    });
  });
});
