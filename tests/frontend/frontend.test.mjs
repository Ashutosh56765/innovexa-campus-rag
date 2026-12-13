import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Resolve extensionless relative ESM imports inside client/src/ (matching Vite bundler resolution)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      try {
        return nextResolve(specifier, context);
      } catch (err) {
        if (err.code === 'ERR_MODULE_NOT_FOUND' && !specifier.endsWith('.js')) {
          const jsUrl = new URL(`${specifier}.js`, context.parentURL);
          if (fs.existsSync(fileURLToPath(jsUrl))) {
            return nextResolve(`${specifier}.js`, context);
          }
        }
        throw err;
      }
    }
    return nextResolve(specifier, context);
  },
});

// Minimal browser globals for testing ESM client services in Node.js
const sessionStore = new Map();
globalThis.window = {
  sessionStorage: {
    getItem: (key) => (sessionStore.has(key) ? sessionStore.get(key) : null),
    setItem: (key, val) => sessionStore.set(key, String(val)),
    removeItem: (key) => sessionStore.delete(key),
    clear: () => sessionStore.clear(),
  },
};

const {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  setUnauthorizedHandler,
  apiRequest,
} = await import('../../client/src/services/apiClient.js');
const { registerUser, loginUser, fetchCurrentUser } = await import(
  '../../client/src/services/authService.js'
);
const {
  fetchDocuments,
  uploadDocumentFile,
  uploadDocumentFiles,
  deleteDocumentById,
  DocumentApiError,
} = await import('../../client/src/services/documentService.js');
const { sendChatQuestion, ChatApiError } = await import(
  '../../client/src/services/chatService.js'
);
const { validateLoginForm, validateRegisterForm } = await import(
  '../../client/src/utils/authValidation.js'
);
const { validateDocumentFile, validateDocumentBatch, MAX_UPLOAD_FILES } = await import(
  '../../client/src/utils/documentValidation.js'
);
const { validateChatQuestion } = await import('../../client/src/utils/chatHelpers.js');

const originalFetch = globalThis.fetch;

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('INNOVEXA Frontend Services & Validation', () => {
  beforeEach(() => {
    clearAuthToken();
    sessionStore.clear();
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthToken();
    sessionStore.clear();
    setUnauthorizedHandler(null);
  });

  it('controls sessionStorage persistence via rememberMe option', () => {
    setAuthToken('tok-mem-only', { rememberMe: false });
    assert.equal(getAuthToken(), 'tok-mem-only');
    assert.equal(window.sessionStorage.getItem('innovexa_auth_token'), null);

    setAuthToken('tok-session', { rememberMe: true });
    assert.equal(getAuthToken(), 'tok-session');
    assert.equal(window.sessionStorage.getItem('innovexa_auth_token'), 'tok-session');

    clearAuthToken();
    assert.equal(getAuthToken(), '');
    assert.equal(window.sessionStorage.getItem('innovexa_auth_token'), null);
  });

  it('registers, logs in, and restores session using backend { success, data } envelope', async () => {
    let capturedRegisterBody = null;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/auth/register')) {
        capturedRegisterBody = JSON.parse(init.body);
        return jsonResponse(201, {
          success: true,
          message: 'Authentication successful',
          data: {
            user: { id: 'u1', name: 'Alex Rivera', email: 'alex@campus.edu', role: 'student' },
            token: 'jwt-reg-123',
          },
        });
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse(200, {
          success: true,
          message: 'Authentication successful',
          data: {
            user: { id: 'u1', name: 'Alex Rivera', email: 'alex@campus.edu', role: 'staff' },
            token: 'jwt-login-456',
          },
        });
      }
      if (url.endsWith('/auth/me')) {
        assert.equal(init.headers.Authorization, 'Bearer jwt-login-456');
        return jsonResponse(200, {
          success: true,
          message: 'Authenticated user retrieved',
          data: {
            user: { id: 'u1', name: 'Alex Rivera', email: 'alex@campus.edu', role: 'staff' },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const reg = await registerUser({
      fullName: 'Alex Rivera',
      email: 'Alex@Campus.Edu',
      password: 'Password123!',
    });
    assert.equal(capturedRegisterBody.name, 'Alex Rivera');
    assert.equal(capturedRegisterBody.fullName, undefined);
    assert.equal(reg.token, 'jwt-reg-123');
    assert.equal(reg.user.fullName, 'Alex Rivera');

    const login = await loginUser({ email: 'alex@campus.edu', password: 'Password123!' });
    assert.equal(login.token, 'jwt-login-456');
    assert.equal(login.user.role, 'staff');

    setAuthToken(login.token, { rememberMe: true });
    const me = await fetchCurrentUser();
    assert.equal(me.email, 'alex@campus.edu');
    assert.equal(me.role, 'staff');
  });

  it('triggers unauthorized handler on 401 and distinguishes network errors', async () => {
    let unauthorizedTriggered = false;
    setUnauthorizedHandler(() => {
      unauthorizedTriggered = true;
    });
    setAuthToken('expired-tok', { rememberMe: true });

    globalThis.fetch = async () =>
      jsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: 'Token expired.' } });

    await assert.rejects(
      () => apiRequest('/documents', { method: 'GET' }),
      (err) => err.status === 401 && err.code === 'TOKEN_EXPIRED'
    );
    assert.equal(unauthorizedTriggered, true);

    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(
      () => apiRequest('/auth/me', { method: 'GET', notifyOnUnauthorized: false }),
      (err) => err.isNetworkError === true && err.code === 'API_UNREACHABLE'
    );
  });

  it('unwraps GET /api/documents, POST /api/documents, and DELETE /api/documents/:id responses', async () => {
    setAuthToken('valid-tok', { rememberMe: true });

    globalThis.fetch = async (url, init) => {
      if (url.includes('/documents?') && init.method === 'GET') {
        return jsonResponse(200, {
          success: true,
          message: 'Documents retrieved successfully.',
          data: {
            documents: [
              {
                id: 'doc-1',
                documentName: 'Handbook.pdf',
                category: 'handbook',
                mimeType: 'application/pdf',
                fileSizeBytes: 2048,
                pageCount: 12,
                chunkCount: 5,
                status: 'indexed',
                documentType: 'official',
                uploadedAt: '2026-12-10T10:00:00.000Z',
              },
            ],
            pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1 },
          },
        });
      }
      if (url.endsWith('/documents') && init.method === 'POST') {
        assert.ok(init.body instanceof FormData);
        assert.equal(init.body.get('documentType'), 'official');
        return jsonResponse(201, {
          success: true,
          message: 'Document uploaded and indexed successfully.',
          data: {
            documentId: 'doc-2',
            documentName: 'Circular.txt',
            documentType: 'official',
            category: 'circular',
            pageCount: null,
            chunkCount: 2,
            status: 'indexed',
          },
        });
      }
      if (url.endsWith('/documents/doc-2') && init.method === 'DELETE') {
        return jsonResponse(200, {
          success: true,
          message: 'Document deleted successfully.',
          data: { deletedDocumentId: 'doc-2', deletedChunksCount: 2 },
        });
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`);
    };

    const list = await fetchDocuments({ documentType: 'official', page: 1, limit: 20 });
    assert.equal(list.documents.length, 1);
    assert.equal(list.documents[0].documentId, 'doc-1');
    assert.equal(list.pagination.totalItems, 1);

    const file = new File(['hello campus'], 'Circular.txt', { type: 'text/plain' });
    const uploaded = await uploadDocumentFile({
      file,
      documentType: 'official',
      category: 'circular',
    });
    assert.equal(uploaded.documentId, 'doc-2');
    assert.equal(uploaded.documentType, 'official');
    assert.equal(uploaded.status, 'indexed');
    assert.equal(uploaded.chunkCount, 2);

    const deleted = await deleteDocumentById('doc-2');
    assert.equal(deleted.deletedDocumentId, 'doc-2');
    assert.equal(deleted.deletedChunksCount, 2);
  });

  it('maps document API errors to DocumentApiError', async () => {
    globalThis.fetch = async () =>
      jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Staff or admin required.' } });

    const file = new File(['test'], 'a.txt', { type: 'text/plain' });
    await assert.rejects(
      () => uploadDocumentFile({ file, documentType: 'official' }),
      (err) => err instanceof DocumentApiError && err.status === 403 && err.code === 'FORBIDDEN'
    );
  });

  it('unwraps POST /api/chat grounded and ungrounded responses and handles 503', async () => {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.question.includes('attendance')) {
        return jsonResponse(200, {
          success: true,
          message: 'Helpdesk response generated successfully.',
          data: {
            answer: 'Minimum attendance is 75%.',
            grounded: true,
            citations: [
              {
                documentId: 'doc-1',
                documentName: 'Handbook.pdf',
                documentType: 'official',
                pageNumber: 14,
                sectionTitle: 'Attendance Policy',
                snippet: 'Minimum attendance is 75%.',
              },
            ],
          },
        });
      }
      return jsonResponse(503, {
        error: { code: 'RAG_SERVICE_UNAVAILABLE', message: 'RAG unavailable' },
      });
    };

    const grounded = await sendChatQuestion({
      question: 'What is the attendance rule?',
      filters: { documentType: 'official', category: 'all' },
    });
    assert.equal(grounded.grounded, true);
    assert.equal(grounded.answer, 'Minimum attendance is 75%.');
    assert.equal(grounded.citations.length, 1);
    assert.equal(grounded.citations[0].pageNumber, 14);

    await assert.rejects(
      () => sendChatQuestion({ question: 'Outage test' }),
      (err) =>
        err instanceof ChatApiError &&
        err.status === 503 &&
        err.isServiceUnavailable === true
    );
  });

  it('validates login, registration, files, and chat questions client-side', () => {
    assert.equal(validateLoginForm({ email: 'bad', password: '' }).isValid, false);
    assert.equal(
      validateRegisterForm({
        fullName: 'A',
        email: 'a@b.com',
        password: 'short',
        confirmPassword: 'other',
        acceptedTerms: false,
      }).isValid,
      false
    );

    const badFile = new File(['{}'], 'bad.json', { type: 'application/json' });
    assert.equal(validateDocumentFile(badFile).isValid, false);

    assert.equal(validateChatQuestion('   ').isValid, false);
    assert.equal(validateChatQuestion('Valid question?').isValid, true);
  });

  it('accepts up to 10 valid files and rejects 11 files in validateDocumentBatch', () => {
    assert.equal(MAX_UPLOAD_FILES, 10);

    const tenFiles = Array.from({ length: 10 }, (_, idx) =>
      new File([`Content ${idx + 1}`], `doc_${idx + 1}.txt`, { type: 'text/plain' })
    );
    const okBatch = validateDocumentBatch(tenFiles);
    assert.equal(okBatch.exceedsMaxFiles, false);
    assert.equal(okBatch.validFiles.length, 10);
    assert.equal(okBatch.errors.length, 0);

    const elevenFiles = [
      ...tenFiles,
      new File(['Content 11'], 'doc_11.txt', { type: 'text/plain' }),
    ];
    const overBatch = validateDocumentBatch(elevenFiles);
    assert.equal(overBatch.exceedsMaxFiles, true);
    assert.equal(overBatch.validFiles.length, 0);
    assert.match(overBatch.errors[0], /maximum of 10 files/i);

    const mixedBatch = validateDocumentBatch([
      new File(['Good'], 'good.txt', { type: 'text/plain' }),
      new File(['{}'], 'bad.json', { type: 'application/json' }),
    ]);
    assert.equal(mixedBatch.exceedsMaxFiles, false);
    assert.equal(mixedBatch.validFiles.length, 1);
    assert.equal(mixedBatch.rejectedFiles.length, 1);
  });

  it('uploads up to 10 files via uploadDocumentFiles and handles 11-file rejection & 207 partial failure', async () => {
    setAuthToken('valid-tok', { rememberMe: true });

    const elevenFiles = Array.from({ length: 11 }, (_, idx) =>
      new File([`Body ${idx}`], `f${idx}.txt`, { type: 'text/plain' })
    );
    await assert.rejects(
      () => uploadDocumentFiles({ files: elevenFiles }),
      (err) => err instanceof DocumentApiError && err.code === 'TOO_MANY_FILES'
    );

    const tenFiles = elevenFiles.slice(0, 10);
    globalThis.fetch = async (url, init) => {
      assert.ok(url.endsWith('/documents'));
      assert.equal(init.method, 'POST');
      assert.ok(init.body instanceof FormData);
      const sentFiles = init.body.getAll('files');
      assert.equal(sentFiles.length, 10);

      return jsonResponse(201, {
        success: true,
        message: '10 document(s) uploaded and indexed successfully.',
        data: {
          results: sentFiles.map((f, idx) => ({
            fileName: f.name,
            status: 'indexed',
            document: {
              documentId: `batch-doc-${idx + 1}`,
              documentName: f.name,
              documentType: 'personal',
              category: 'other',
              pageCount: null,
              chunkCount: 1,
              status: 'indexed',
            },
          })),
          summary: { total: 10, succeeded: 10, failed: 0 },
        },
      });
    };

    const batchOk = await uploadDocumentFiles({ files: tenFiles, documentType: 'personal' });
    assert.equal(batchOk.summary.total, 10);
    assert.equal(batchOk.summary.succeeded, 10);
    assert.equal(batchOk.documents.length, 10);

    // Partial failure (207 Multi-Status)
    globalThis.fetch = async () =>
      jsonResponse(207, {
        success: true,
        message: 'Uploaded 1 of 2 documents; 1 failed.',
        data: {
          results: [
            {
              fileName: 'good.txt',
              status: 'indexed',
              document: {
                documentId: 'ok-1',
                documentName: 'good.txt',
                documentType: 'personal',
                category: 'other',
                pageCount: null,
                chunkCount: 1,
                status: 'indexed',
              },
            },
            {
              fileName: 'spoof.pdf',
              status: 'failed',
              error: { code: 'INVALID_FILE_SIGNATURE', message: 'Invalid signature.' },
            },
          ],
          summary: { total: 2, succeeded: 1, failed: 1 },
        },
      });

    const partial = await uploadDocumentFiles({
      files: [
        new File(['ok'], 'good.txt', { type: 'text/plain' }),
        new File(['bad'], 'spoof.pdf', { type: 'application/pdf' }),
      ],
    });
    assert.equal(partial.summary.succeeded, 1);
    assert.equal(partial.summary.failed, 1);
    assert.equal(partial.results[0].status, 'indexed');
    assert.equal(partial.results[1].status, 'failed');
    assert.equal(partial.results[1].error.code, 'INVALID_FILE_SIGNATURE');

    // Maps 429 rate-limit, 429 quota-exhausted, and 502 auth error safely
    for (const [status, code, msg] of [
      [429, 'RAG_RATE_LIMIT_ERROR', 'Gemini embedding request was temporarily rate-limited. Please wait 5s and try again.'],
      [429, 'RAG_QUOTA_EXHAUSTED', 'Gemini API quota has been exhausted.'],
      [502, 'RAG_AUTH_ERROR', 'AI helpdesk API credentials are invalid or lack permission.'],
    ]) {
      globalThis.fetch = async () => jsonResponse(status, { error: { code, message: msg } });
      await assert.rejects(
        () => uploadDocumentFile({ file: new File(['hello'], 'doc.txt', { type: 'text/plain' }) }),
        (err) => err instanceof DocumentApiError && err.status === status && err.code === code && err.message === msg
      );
    }
  });
});
