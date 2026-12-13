'use strict';

const { ensureTestEnv, startHttpServer, sendJsonRequest, TEST_IDS } = require('../../fixtures/fixtureBuilder');
ensureTestEnv();

const { describe, it, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const mongoose = require('../../../server/node_modules/mongoose');
const jwt = require('../../../server/node_modules/jsonwebtoken');

const app = require('../../../server/app');
const { env } = require('../../../server/config/env');
const User = require('../../../server/models/User');
const { signAccessToken, verifyAccessToken } = require('../../../server/utils/jwt');
const { requireRole } = require('../../../server/middleware/roleMiddleware');

describe('Member 5 Backend API — Health, Auth, JWT & RBAC', () => {
  let serverHandle;
  let baseUrl;

  before(async () => {
    serverHandle = await startHttpServer(app);
    baseUrl = serverHandle.baseUrl;
  });

  after(async () => {
    await serverHandle.close();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('GET /api/health reports 200 ok when connected and 503 degraded when disconnected', async () => {
    const conn = mongoose.connection;
    const descriptor = Object.getOwnPropertyDescriptor(conn, 'readyState');

    try {
      Object.defineProperty(conn, 'readyState', { configurable: true, value: 1 });
      const healthy = await sendJsonRequest(baseUrl, '/api/health');
      assert.equal(healthy.status, 200);
      assert.equal(healthy.json.status, 'ok');
      assert.equal(healthy.json.database, 'connected');
      assert.ok(!Number.isNaN(Date.parse(healthy.json.timestamp)));

      Object.defineProperty(conn, 'readyState', { configurable: true, value: 0 });
      const degraded = await sendJsonRequest(baseUrl, '/api/health');
      assert.equal(degraded.status, 503);
      assert.equal(degraded.json.status, 'degraded');
      assert.equal(degraded.json.database, 'disconnected');
    } finally {
      if (descriptor) {
        Object.defineProperty(conn, 'readyState', descriptor);
      } else {
        delete conn.readyState;
      }
    }
  });

  it('POST /api/auth/register creates a student user with bcrypt hash and strips passwordHash', async () => {
    let persistedPayload = null;

    mock.method(User, 'findOne', () => ({
      select: () => ({
        lean: async () => null,
      }),
    }));

    mock.method(User, 'create', async (payload) => {
      const doc = new User(payload);
      await doc.validate();
      const hooks = [];
      await User.schema.s.hooks.execPre('save', doc, hooks);
      persistedPayload = {
        _id: doc._id,
        name: doc.name,
        email: doc.email,
        role: doc.role,
        passwordHash: doc.passwordHash,
      };
      return doc;
    });

    const res = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Member Five Tester',
        email: 'M5.Student@Campus.EDU',
        password: 'StrongPassword#2026',
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.user.email, 'm5.student@campus.edu');
    assert.equal(res.json.data.user.role, 'student');
    assert.equal(res.json.data.user.passwordHash, undefined);
    assert.ok(typeof res.json.data.token === 'string' && res.json.data.token.length > 20);
    assert.match(persistedPayload.passwordHash, /^\$2[aby]\$/);
    assert.notEqual(persistedPayload.passwordHash, 'StrongPassword#2026');

    const decoded = verifyAccessToken(res.json.data.token);
    assert.equal(decoded.id, String(persistedPayload._id));
    assert.equal(decoded.role, 'student');
  });

  it('POST /api/auth/register rejects duplicate email (409), weak passwords, whitespace passwords, and unknown role fields', async () => {
    // 1. Duplicate email
    mock.method(User, 'findOne', () => ({
      select: () => ({
        lean: async () => ({ _id: TEST_IDS.studentA }),
      }),
    }));

    const dup = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Duplicate User',
        email: 'existing@campus.edu',
        password: 'ValidPassword123',
      },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'EMAIL_ALREADY_EXISTS');

    // 2. Role escalation attempt rejected by strict Zod schema
    const roleEscalation = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Escalation User',
        email: 'esc@campus.edu',
        password: 'ValidPassword123',
        role: 'admin',
      },
    });
    assert.equal(roleEscalation.status, 400);
    assert.equal(roleEscalation.json.error.code, 'VALIDATION_ERROR');

    // 3. Whitespace-only 8-char password
    const spacePass = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Space Pass',
        email: 'space@campus.edu',
        password: '        ',
      },
    });
    assert.equal(spacePass.status, 400);
    assert.equal(spacePass.json.error.code, 'VALIDATION_ERROR');

    // 4. Short password and invalid email
    const shortPass = await sendJsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'A',
        email: 'not-an-email',
        password: '123',
      },
    });
    assert.equal(shortPass.status, 400);
    assert.equal(shortPass.json.error.code, 'VALIDATION_ERROR');
  });

  it('POST /api/auth/login validates bcrypt credentials and rejects bad password or missing user with 401', async () => {
    const userDoc = new User({
      _id: TEST_IDS.staffUser,
      name: 'Staff Coordinator',
      email: 'staff@campus.edu',
      passwordHash: 'CampusStaff#2026',
      role: 'staff',
    });
    await User.schema.s.hooks.execPre('save', userDoc, []);

    mock.method(User, 'findOne', (query) => ({
      select: async (projection) => {
        assert.equal(projection, '+passwordHash');
        return query.email === 'staff@campus.edu' ? userDoc : null;
      },
    }));

    const okLogin = await sendJsonRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        email: 'STAFF@campus.edu',
        password: 'CampusStaff#2026',
      },
    });
    assert.equal(okLogin.status, 200);
    assert.equal(okLogin.json.success, true);
    assert.equal(okLogin.json.data.user.role, 'staff');
    assert.equal(okLogin.json.data.user.passwordHash, undefined);
    assert.ok(okLogin.json.data.token);

    const badPass = await sendJsonRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        email: 'staff@campus.edu',
        password: 'WrongPassword!',
      },
    });
    assert.equal(badPass.status, 401);
    assert.equal(badPass.json.error.code, 'INVALID_CREDENTIALS');

    const unknownEmail = await sendJsonRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        email: 'nobody@campus.edu',
        password: 'AnyPassword123',
      },
    });
    assert.equal(unknownEmail.status, 401);
    assert.equal(unknownEmail.json.error.code, 'INVALID_CREDENTIALS');
  });

  it('GET /api/auth/me enforces JWT authentication, rejects invalid/expired/missing tokens, and omits sensitive fields', async () => {
    const studentUser = new User({
      _id: TEST_IDS.studentA,
      name: 'Student One',
      email: 'student1@campus.edu',
      passwordHash: '$2a$12$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO123456789012',
      role: 'student',
    });

    mock.method(User, 'findById', async (id) =>
      String(id) === TEST_IDS.studentA ? studentUser : null
    );

    // Valid token
    const validToken = signAccessToken({ id: TEST_IDS.studentA, role: 'student' });
    const meOk = await sendJsonRequest(baseUrl, '/api/auth/me', { token: validToken });
    assert.equal(meOk.status, 200);
    assert.equal(meOk.json.success, true);
    assert.equal(meOk.json.data.user.id, TEST_IDS.studentA);
    assert.equal(meOk.json.data.user.email, 'student1@campus.edu');
    assert.equal(meOk.json.data.user.passwordHash, undefined);
    assert.equal(meOk.json.data.token, undefined);

    // Missing token
    const noToken = await sendJsonRequest(baseUrl, '/api/auth/me');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.json.error.code, 'UNAUTHORIZED');

    // Wrong Authorization scheme
    const basicScheme = await sendJsonRequest(baseUrl, '/api/auth/me', {
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    });
    assert.equal(basicScheme.status, 401);
    assert.equal(basicScheme.json.error.code, 'UNAUTHORIZED');

    // Expired JWT
    const expiredToken = jwt.sign(
      { sub: TEST_IDS.studentA, role: 'student' },
      env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: -5 }
    );
    const expiredRes = await sendJsonRequest(baseUrl, '/api/auth/me', { token: expiredToken });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.json.error.code, 'TOKEN_EXPIRED');

    // Tampered / wrong secret JWT
    const tamperedToken = jwt.sign(
      { sub: TEST_IDS.studentA, role: 'admin' },
      'wrong_secret_key_that_does_not_match_server_32chars',
      { algorithm: 'HS256', expiresIn: '1h' }
    );
    const invalidRes = await sendJsonRequest(baseUrl, '/api/auth/me', { token: tamperedToken });
    assert.equal(invalidRes.status, 401);
    assert.equal(invalidRes.json.error.code, 'INVALID_TOKEN');

    // Deleted user in DB
    const ghostToken = signAccessToken({ id: TEST_IDS.studentB, role: 'student' });
    const ghostRes = await sendJsonRequest(baseUrl, '/api/auth/me', { token: ghostToken });
    assert.equal(ghostRes.status, 401);
    assert.equal(ghostRes.json.error.code, 'UNAUTHORIZED');
  });

  it('enforces role-based authorization middleware and rejects unknown routes cleanly', () => {
    const guard = requireRole('staff', 'admin');
    const seen = [];

    guard({}, {}, (err) => seen.push(err));
    assert.equal(seen[0].statusCode, 401);
    assert.equal(seen[0].code, 'UNAUTHORIZED');

    guard({ user: { id: TEST_IDS.studentA, role: 'student' } }, {}, (err) => seen.push(err));
    assert.equal(seen[1].statusCode, 403);
    assert.equal(seen[1].code, 'FORBIDDEN');

    guard({ user: { id: TEST_IDS.staffUser, role: 'staff' } }, {}, (err) => seen.push(err));
    assert.equal(seen[2], undefined);

    guard({ user: { id: TEST_IDS.adminUser, role: 'admin' } }, {}, (err) => seen.push(err));
    assert.equal(seen[3], undefined);
  });

  it('returns structured 404 JSON without reflecting URL path for unknown API endpoints', async () => {
    const res = await sendJsonRequest(baseUrl, '/api/does-not-exist/<script>alert(1)</script>');
    assert.equal(res.status, 404);
    assert.equal(res.json.error.code, 'NOT_FOUND');
    assert.equal(res.text.includes('<script>'), false);
  });
});
