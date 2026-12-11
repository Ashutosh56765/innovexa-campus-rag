# INNOVEXA – Security Review & Verification Checklist

This document defines the mandatory security review standards for every pull request and feature in **INNOVEXA – AI Campus Helpdesk & Document Q&A (RAG)**.

---

## 1. Secrets & Credential Hygiene
- [ ] Zero hardcoded API keys, tokens, database URIs, or passwords in `client/`, `server/`, `docs/`, `skills/`, or `tests/`.
- [ ] `.env` and all environment-specific secret files are excluded in `.gitignore`.
- [ ] `.env.example` contains placeholder names and non-sensitive defaults only.
- [ ] No backend secrets (`GEMINI_API_KEY`, `MONGODB_URI`) are prefixed with `VITE_` or bundled into `client/dist/`.
- [ ] Error responses and server logs never leak stack traces, environment variables, or raw database connection strings to clients.

## 2. Input Validation, Output Sanitization & API Hardening
- [ ] All `POST`, `PUT`, `PATCH`, and `DELETE` request bodies, URL parameters, and query strings are validated with strict schemas (type, length, format, allowed values).
- [ ] User-supplied text and document metadata are validated and normalized before storage. Original extracted document text and retrieved excerpts are preserved accurately and safely escaped or sanitized before frontend rendering (XSS prevention; avoid `dangerouslySetInnerHTML` with unsanitized HTML/markdown).
- [ ] Query inputs sent to MongoDB are sanitized to prevent NoSQL operator injection (e.g., rejecting unexpected `$` keys or unvalidated objects).
- [ ] **Broken Access Control:** Administrative or mutating endpoints (such as document upload and `DELETE /api/documents/:id`) enforce explicit authorization/access checks so unauthorized users cannot alter or delete institutional documents.
- [ ] **CSRF Protection:** If cookie-based sessions or auth tokens are used, enforce CSRF tokens and strict `SameSite`/`HttpOnly`/`Secure` cookie attributes (or use stateless Authorization headers without ambient cookies).
- [ ] **CORS Policy:** CORS is restricted to explicitly configured `CLIENT_ORIGIN` values rather than wildcard `*` in production.
- [ ] **Rate Limiting & Payload Bounds:** Request body size limits and rate limiting are enforced, especially on document upload and Gemini Q&A endpoints, to prevent quota exhaustion and DoS.

## 3. File Upload & Storage Security
- [ ] Uploaded files are validated by both extension and actual MIME type/header before parsing.
- [ ] File size is strictly bounded (`MAX_UPLOAD_SIZE_MB`).
- [ ] Stored/staged filenames are generated safely (e.g., UUID-based) rather than trusting user-supplied filenames, preventing path traversal (`../`).
- [ ] Temporary files in `server/uploads/` are cleaned up after text extraction/chunking or on failure.
- [ ] `server/uploads/*` (except `.gitkeep`) remains gitignored so private or temporary institutional files are never committed.

## 4. RAG, AI Prompt Security & API Failure Handling (Google Gemini API)
- [ ] System instructions and user/document content are cleanly separated in Gemini API calls.
- [ ] Prompts follow **RCTCO** rules and explicitly instruct the model to treat retrieved document chunks and user prompts as untrusted data (mitigating indirect prompt injection from uploaded PDFs).
- [ ] Responses are grounded strictly in retrieved MongoDB Atlas Vector Search chunks; out-of-scope queries trigger an explicit "not found in uploaded documents" response.
- [ ] Citation fields (`documentName`, `page`, `section`) are derived from verified database chunk metadata rather than trusting unverified model text alone.
- [ ] **AI API Failure Handling:** Timeouts, quota/rate-limit errors (`429`), and upstream Google Gemini API failures are handled gracefully with structured error responses and retries/backoff where appropriate—never falling back to fake or fabricated AI answers and never exposing raw API keys or upstream error payloads to clients.
- [ ] Frontend renders AI responses safely (no `dangerouslySetInnerHTML` with unsanitized markdown/HTML) to prevent XSS.

## 5. Dependency & Supply-Chain Security
- [ ] Only necessary, well-maintained npm packages are installed in `client/` and `server/`.
- [ ] Lockfiles (`package-lock.json`) are reviewed when dependencies change.
- [ ] `npm audit` (or equivalent vulnerability check) is run and critical/high issues are addressed prior to merge.

## 6. Pre-Merge Verification Gate
Before marking any feature complete:
1. All automated tests in `tests/frontend/` and `tests/backend/` pass.
2. Manual/automated security checks above pass with no unresolved findings.
3. Git diff is inspected (`git status`, `git diff`) to ensure no secrets, temporary uploads, build artifacts, or unintended edits to other team members' modules are included.
