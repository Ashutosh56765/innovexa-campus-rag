# INNOVEXA – Team Ownership & Collaboration Guide

> **Status:** Foundation governance document aligned with [architecture.md](architecture.md), [data-flow.md](data-flow.md), [api-documentation.md](api-documentation.md), and [database-schema.md](database-schema.md).

This guide explains how the five-member INNOVEXA team divides folders, responsibilities, Git branches, and integration tasks so everyone can work at the same time without merge conflicts or accidental overwrites.

---

## 1. Quick Overview of the Five-Member Division

| Member | Role | Primary Owned Path(s) | Main Focus |
| :--- | :--- | :--- | :--- |
| **Member 1** | Frontend | `client/src/` | React + Vite UI, document upload/list views, AI chat interface, and citation display |
| **Member 2** | Backend | `server/config/`, `server/controllers/`, `server/middleware/`, `server/models/`, `server/routes/`, `server/utils/` | Express API endpoints, auth/ownership checks, upload validation, MongoDB schemas, and config |
| **Member 3** | Document Processing | `server/services/documentProcessing/` | File text extraction (PDF/DOCX/TXT), page/section metadata, text chunking, and temp file cleanup |
| **Member 4** | AI / RAG | `server/services/rag/` | Gemini embeddings, MongoDB Atlas `$vectorSearch` retrieval, RCTCO prompting, and verified citations |
| **Member 5** | Testing, Security, Integration & Deployment | `tests/`, security review, deployment configuration | Automated tests (`tests/frontend/`, `tests/backend/`), security audits, E2E integration, and deployment |

> **Privacy Note:** Keep all repository documentation free of personal names or private details. Refer to roles as **Member 1** through **Member 5** across branches, docs, and checklists.

---

## 2. Exact File & Folder Ownership

Each member should work **only inside their assigned directory** for day-to-day feature work. Directories marked *(planned)* do not have source files yet and will be created by their owner during implementation.

### Member 1 – Frontend (`client/src/`)
Owns all React application source code under `client/src/`:
- `client/src/assets/` — Static images, icons, and global stylesheets.
- `client/src/components/` — Reusable UI components (document uploader for official/personal files, document list separating official and personal uploads, chat message thread, citation badge/drawer).
- `client/src/context/` — Shared React Context providers (such as auth/user context, upload status, or chat session state).
- `client/src/hooks/` — Custom React hooks (chat state, upload progress, API polling/loading states).
- `client/src/pages/` — Top-level views (Helpdesk Chat page, Document Management page).
- `client/src/services/` — HTTP client wrappers calling `/api/health`, `/api/documents`, and `/api/chat`.
- `client/src/utils/` — Pure client-side helpers (validation, safe text/citation formatting).

### Member 2 – Backend (`server/config/`, `controllers/`, `middleware/`, `models/`, `routes/`, `utils/`)
Owns the Express API layer, database models, and shared backend configuration:
- `server/config/` — Environment variable loader/validation, MongoDB Atlas connection setup, and Google Gemini client initialization.
- `server/controllers/` — Thin HTTP request/response handlers (`health`, `documents`, `chat`) that delegate processing to `server/services/`.
- `server/middleware/` — Input/schema validation, authentication & role/ownership enforcement, `multer`/upload validation (MIME, extension, size), rate limiting, CORS/security headers, and centralized error handling.
- `server/models/` — Mongoose/MongoDB schemas for `documents`, `document_chunks`, and optional `chat_logs` (matching `docs/database-schema.md`).
- `server/routes/` — Express route definitions for `/api/health`, `/api/documents`, and `/api/chat`.
- `server/utils/` — Shared backend helper utilities (filename sanitization, standard `{ error: { code, message } }` formatters, safe text helpers).
- **Note on `server/uploads/`:** Temporary staging directory used during document upload. Only `.gitkeep` is tracked in Git; uploaded files are never committed.

### Member 3 – Document Processing (`server/services/documentProcessing/`)
Owns the document ingestion and chunking pipeline inside `server/services/documentProcessing/` *(planned subfolder)*:
- File parsing modules for supported types (PDF, DOCX, TXT).
- Page-by-page text extraction and section heading detection (`sectionTitle`, defaulting to `"General"` when no heading is detected).
- Overlapping text chunking tagged with `documentId`, `documentName`, `documentType` (`official` or `personal`), `ownerId`, `category`, `pageNumber`, `sectionTitle`, and `chunkIndex`.
- Temporary file cleanup logic to delete staged files from `server/uploads/` after extraction succeeds or if extraction fails.

### Member 4 – AI / RAG (`server/services/rag/`)
Owns the embedding, retrieval, and grounded answer generation pipeline inside `server/services/rag/` *(planned subfolder)*:
- Embedding generation service calling the configured Google Gemini embedding model (`GEMINI_EMBEDDING_MODEL`) for both document chunks and user questions.
- Access-controlled vector retrieval service executing MongoDB Atlas `$vectorSearch` on `document_chunks` using pre-retrieval filters (`documentType`, `ownerId`, `category`, `documentId`).
- Grounded response synthesis using the **RCTCO** (Role, Context, Task, Constraints, Output) framework with `GEMINI_GENERATION_MODEL`.
- Citation assembly from retrieved database chunk metadata (`documentId`, `documentName`, `documentType`, `pageNumber`, `sectionTitle`, `snippet`) and explicit `"insufficient information"` fallback when context is missing (`grounded: false`, `citations: []`).

### Member 5 – Testing, Security, Integration & Deployment (`tests/`, Security Review, Deployment Config)
Owns quality assurance, security verification, end-to-end integration, and deployment setup:
- `tests/frontend/` — Frontend unit and component tests.
- `tests/backend/` — Backend unit, API integration, access-control, upload-validation, and RAG-grounding tests.
- Security review governance based on [skills/security-review.md](../skills/security-review.md) (auditing PRs for secret hygiene, upload safety, access control, prompt-injection defense, and `npm audit`).
- Deployment configuration files (e.g., build/start scripts, hosting/platform config files, environment checklists, and CI workflow configs if added).

---

## 3. Detailed Responsibilities by Member

### Member 1 – Frontend
1. Build the Document Management view supporting `official` uploads (admin/staff) and `personal` uploads (students), clearly separating official and personal documents in the list.
2. Build the AI Helpdesk Chat view with optional filters (`documentType`, `category`, `documentIds`), loading states, and clean rendering of `answer`, `grounded` status, and `citations` (`documentName`, `pageNumber`, `sectionTitle`, `snippet`).
3. Render all AI responses and document excerpts safely in React without `dangerouslySetInnerHTML` on unsanitized HTML/markdown.
4. Keep all secrets out of `client/`—only use the public `VITE_API_BASE_URL` environment variable.
5. Handle API errors using the standard `{ error: { code, message } }` format (`400`, `401`, `403`, `404`, `413`, `429`, `500`).

### Member 2 – Backend
1. Configure Express, CORS (`CLIENT_ORIGIN`), rate limiting, body size limits, MongoDB Atlas connection, and Gemini client setup in `server/config/` and `server/middleware/`.
2. Define Mongoose schemas for `documents`, `document_chunks`, and (if enabled) `chat_logs` in `server/models/` matching `docs/database-schema.md`.
3. Implement routes and controllers for:
   - `GET /api/health`
   - `POST /api/documents`
   - `GET /api/documents`
   - `DELETE /api/documents/:id`
   - `POST /api/chat`
4. Enforce authentication, role checks, and document ownership on every route:
   - Only admin/staff can upload or delete `official` documents.
   - Students can upload, view, and delete only their own `personal` documents (never another student's).
   - Assign `uploadedBy` and `ownerId` strictly on the server from the authenticated user—never trust client-supplied ownership fields.
5. Validate uploaded files (extension, actual MIME type/signature, `MAX_UPLOAD_SIZE_MB`) and sanitize filenames with UUID-based staging names in `server/uploads/`.
6. Ensure rollback/cleanup on failure: if document processing, embedding, or DB persistence fails, delete incomplete DB records/chunks and clean up temporary files.

### Member 3 – Document Processing
1. Accept a staged file path and document metadata from Member 2's upload controller.
2. Extract clean text page-by-page (`pageNumber` starting at 1) from PDF, DOCX, and TXT files.
3. Detect section headings where possible (`sectionTitle`), falling back to `"General"` if none is found.
4. Split extracted text into consistent, overlapping chunks and return structured chunk objects plus `pageCount` and `chunkCount` to the caller.
5. Guarantee that temporary files in `server/uploads/` are deleted in both success and error paths (`try / finally`).
6. Preserve original document meaning without executing or interpreting embedded instructions inside uploaded files.

### Member 4 – AI / RAG
1. Provide a clean embedding function to convert document chunk batches (during `POST /api/documents`) and user questions (during `POST /api/chat`) into vectors using Google Gemini.
2. Build the MongoDB Atlas `$vectorSearch` query on `document_chunks` so **ownership and document-type filters run inside the vector search stage** (students retrieve only `official` documents + their own `personal` documents; optional `category` and `documentIds` filters are also applied cleanly).
3. Construct prompts strictly following the **RCTCO** framework from `Skill.md`:
   - **Role:** Campus helpdesk assistant answering solely from verified institutional documents.
   - **Context:** Top retrieved chunks with `documentName`, `pageNumber`, `sectionTitle`, and chunk text.
   - **Task:** Answer the user's question clearly using only the provided chunks.
   - **Constraints:** Zero hallucination; treat document text and user queries as untrusted data (prompt-injection defense); return an explicit insufficient-information response if context is missing.
   - **Output:** Answer text paired with structured citation metadata.
4. Assemble `citations` from retrieved MongoDB chunk metadata—never invent or trust unverified citations from raw LLM output.
5. Handle Gemini API timeouts, `429` rate limits, and upstream failures gracefully without returning fake or mocked AI answers.

### Member 5 – Testing, Security, Integration & Deployment
1. Maintain automated test suites in `tests/frontend/` and `tests/backend/` covering:
   - API contract compliance (`GET /api/health`, `POST/GET/DELETE /api/documents`, `POST /api/chat`)
   - Role and ownership access control (personal document isolation)
   - Upload validation (disallowed MIME types, oversized files, path traversal)
   - Document chunking metadata and cleanup on failure
   - RAG grounding, insufficient-information fallback, and citation accuracy
   - Frontend component rendering and XSS safety
2. Review every Pull Request against [skills/security-review.md](../skills/security-review.md) before merge.
3. Run `npm audit` (or dependency vulnerability checks) whenever `package.json` or lockfiles change.
4. Coordinate full-stack integration checks across all five members' modules.
5. Own deployment configuration, environment variable verification (`.env.example` vs hosting dashboard), and production readiness checks.

---

## 4. Shared-File Modification Rules

Some files affect the entire team and do not belong to a single feature subfolder. **Do not edit shared files casually inside an unrelated feature PR.**

| Shared File / Folder | Who Primarily Coordinates It | Rule for Team Members |
| :--- | :--- | :--- |
| `docs/*.md` (`architecture.md`, `data-flow.md`, `api-documentation.md`, `database-schema.md`, `team-ownership.md`) | All members (contract changes agreed as a team) | Propose contract/schema changes in a dedicated docs PR or get agreement from affected owners before changing API payloads or DB fields. |
| `README.md`, `Skill.md`, `skills/*` | Member 5 (with team agreement) | Only update when project-wide setup, standards, or security rules change. |
| `.env.example`, `.gitignore` | Member 2 & Member 5 | Never add real secrets. If a new env variable is needed, coordinate with Member 2 and Member 5 and update `.env.example` in a small, clear commit. |
| Root `package.json` | Member 5 | Scripts and root workspace metadata are maintained by Member 5. |
| `client/package.json` & Vite config files (`client/index.html`, `client/vite.config.*`) | Member 1 (reviewed by Member 5) | Member 1 manages frontend dependencies; Member 5 reviews lockfile/security impact (`npm audit`). |
| `server/package.json` & server entry files (`server/app.js`, `server/server.js`) | Member 2 (reviewed by Member 5) | Member 2 owns Express app wiring and backend dependency additions; Member 3 & Member 4 request new packages (e.g., PDF parser, Gemini SDK) through coordination so `package.json` conflicts do not occur. |
| `server/services/` root folder | Member 3 & Member 4 | Keep `documentProcessing/` (Member 3) and `rag/` (Member 4) in separate subdirectories. Do not place loose files in `server/services/` unless agreed by Members 2, 3, and 4. |
| Deployment configs (e.g., `Dockerfile`, `render.yaml`, `vercel.json`, `.github/workflows/`) | Member 5 | Only Member 5 modifies deployment and CI pipelines. |

---

## 5. API & Service Integration Responsibilities

INNOVEXA works smoothly when each boundary has a clear handoff:

```text
[Member 1: client/src/]
        │  HTTP / JSON / multipart-form-data (/api/health, /api/documents, /api/chat)
        ▼
[Member 2: server/routes/ -> middleware/ -> controllers/ <-> models/]
        │                                       │
        │ (file path + doc metadata)            │ (question/chunks + ownership filter)
        ▼                                       ▼
[Member 3: server/services/             [Member 4: server/services/rag/]
 documentProcessing/]                    - embedChunks() / embedQuery()
 - extractAndChunkDocument()             - retrieveAuthorizedChunks()
 - cleanupTempFile()                     - generateGroundedAnswer()
```

### Integration Handoffs
1. **Frontend ↔ Backend (`Member 1` ↔ `Member 2`):**
   - Follow `docs/api-documentation.md` as the single source of truth for request fields, query parameters, response shapes, and error codes (`{ error: { code, message } }`).
   - Member 2 ensures endpoints match documented shapes; Member 1 ensures `client/src/services/` parses those exact shapes and handles all error statuses (`400`, `401`, `403`, `404`, `413`, `429`, `500`).
2. **Backend Controllers ↔ Document Processing (`Member 2` ↔ `Member 3`):**
   - Member 2's upload controller validates auth, MIME/size, and saves a safe temporary file in `server/uploads/`, then passes the staged file info to Member 3's service.
   - Member 3's `documentProcessing/` service returns `{ pageCount, chunks }` (each chunk containing `pageNumber`, `sectionTitle`, `chunkIndex`, `content`) and removes the temporary file in `server/uploads/`.
3. **Backend Controllers ↔ AI / RAG (`Member 2` ↔ `Member 4`):**
   - On upload (`POST /api/documents`): Member 2 passes extracted chunks to Member 4's embedding service, then stores the `documents` record and `document_chunks` vectors using Member 2's Mongoose models (or rolls back on failure).
   - On chat (`POST /api/chat`): Member 2 passes the validated `question`, user identity/role (`ownerId`, role), and optional `filters` (`documentType`, `category`, `documentIds`) to Member 4's RAG service. Member 4 returns `{ answer, grounded, citations }`.
4. **Database Schema Alignment (`Member 2` ↔ `Member 3` & `Member 4`):**
   - Member 2 owns `server/models/`, but field names (`documentType`, `ownerId`, `uploadedBy`, `category`, `pageNumber`, `sectionTitle`, `chunkIndex`, `embedding`) must match `docs/database-schema.md` so Member 3's chunk metadata and Member 4's `$vectorSearch` filter fields match without mismatches.
5. **End-to-End Integration (`Member 5` with Members 1–4):**
   - Member 5 writes integration tests against the connected pipeline and verifies that every boundary handles real failures cleanly (invalid file, unauthorized user, empty retrieval, Gemini outage).

---

## 6. Feature Branch Names

Use the `feature/<area>-<short-task>` naming pattern (lowercase, hyphens only). Never push directly to `main`.

| Member | Branch Prefix | Example Feature Branch Names |
| :--- | :--- | :--- |
| **Member 1 (Frontend)** | `feature/frontend-*` | `feature/frontend-setup-ui`, `feature/frontend-document-upload`, `feature/frontend-chat-citations` |
| **Member 2 (Backend)** | `feature/backend-*` | `feature/backend-config-models`, `feature/backend-documents-api`, `feature/backend-auth-middleware` |
| **Member 3 (Document Processing)** | `feature/doc-processing-*` | `feature/doc-processing-pdf-parser`, `feature/doc-processing-chunking`, `feature/doc-processing-cleanup` |
| **Member 4 (AI / RAG)** | `feature/ai-rag-*` | `feature/ai-rag-embeddings`, `feature/ai-rag-vector-search`, `feature/ai-rag-rctco-synthesis` |
| **Member 5 (Testing, Security & Deploy)** | `feature/qa-*` or `feature/deploy-*` | `feature/qa-backend-tests`, `feature/qa-frontend-tests`, `feature/qa-security-audit`, `feature/deploy-config` |

For small bug fixes after a feature is merged, use `fix/<area>-<short-issue>` (for example, `fix/backend-upload-cleanup` or `fix/frontend-citation-link`).

---

## 7. Commit and Pull Request (PR) Workflow

Follow these beginner-friendly Git steps for every task:

### Step 1: Sync with `main` and Create Your Branch
```bash
git checkout main
git pull origin main
git checkout -b feature/<your-branch-name>
```

### Step 2: Work Only in Your Assigned Folders
- Edit files only inside your owned directory.
- Keep commits small and focused on one logical change.

### Step 3: Write Clear Commit Messages
Use a simple, consistent format: `<type>(<scope>): <short description>`
- `feat(frontend): add document upload form with type selector`
- `feat(backend): add ownership check to DELETE /api/documents/:id`
- `feat(doc-processing): extract page numbers and section headings from PDF`
- `feat(ai-rag): enforce ownerId filter in Atlas vectorSearch pipeline`
- `test(backend): add personal document isolation tests`
- `docs(team): update team ownership guide`

### Step 4: Inspect Before Pushing
Before pushing, always check what files you changed:
```bash
git status
git diff
```
Confirm:
- No `.env`, API keys, `node_modules/`, build folders (`dist/`), or test files inside `server/uploads/` are staged.
- You did not accidentally modify another member's files.

### Step 5: Open a Pull Request (PR)
1. Push your branch: `git push -u origin feature/<your-branch-name>`
2. Open a PR targeting `main`.
3. Fill in a short PR summary:
   - What changed and which files/folders were touched.
   - How you tested it (commands run and results).
   - Confirmation that `skills/security-review.md` checks were reviewed.
4. Request review from **Member 5** (for tests/security) plus any member whose integration boundary is affected (for example, Member 2 reviews Member 3/4 service interfaces).
5. Merge only after approvals and all checks pass, then delete the merged feature branch.

---

## 8. Rules to Avoid Editing the Same Files

1. **Respect Folder Boundaries:** Never edit files outside your owned paths in a feature PR. If you discover a bug or missing helper in another member's folder, ask that member to make the change (or open a small, agreed-upon PR).
2. **Use Separate Service Subfolders:** Member 3 works exclusively in `server/services/documentProcessing/` and Member 4 works exclusively in `server/services/rag/`. Neither member edits `server/controllers/` or `server/routes/`.
3. **Lock Interfaces Before Coding:** Agree on function names, parameters, and return objects in `docs/` before building dependent code so Member 2, Member 3, and Member 4 can develop independently without editing each other's files.
4. **Centralize Dependency Updates:** When a new npm package is needed, agree on it first so only the package owner (`Member 1` for `client/`, `Member 2` for `server/`, `Member 5` for root) updates `package.json` and the lockfile in a dedicated PR.
5. **Pull `main` Daily:** Run `git pull origin main` (or merge `main` into your feature branch) regularly to catch shared updates early and avoid large conflicts at merge time.
6. **Keep PRs Small:** Smaller, single-feature PRs review faster and rarely collide with teammates' work.

---

## 9. Testing and Security Requirements Before Merging

No Pull Request may be merged into `main` until **all** requirements below are satisfied (aligned with `Skill.md`, `skills/SKILL.md`, and `skills/security-review.md`):

### Testing Requirements
- [ ] **Automated Tests Pass:** Relevant unit and integration tests in `tests/frontend/` and `tests/backend/` run and pass with no skipped assertions.
- [ ] **Real Behavior Verified:** No fake or mocked AI answers in production paths; RAG tests verify real grounding or explicit insufficient-information responses (`grounded: false`, `citations: []`).
- [ ] **API & Schema Alignment:** Endpoints and database fields match `docs/api-documentation.md`, `docs/data-flow.md`, and `docs/database-schema.md`.
- [ ] **Edge & Failure Paths Tested:** Oversized/invalid uploads, missing context, unauthorized access attempts, and cleanup of `server/uploads/` on failure are verified.

### Security Requirements (`skills/security-review.md`)
- [ ] **Zero Secrets Committed:** No `GEMINI_API_KEY`, `MONGODB_URI`, tokens, or passwords in code, docs, or tests; no server secrets prefixed with `VITE_`.
- [ ] **Strict Input & Upload Validation:** All request bodies, params, and queries are validated; uploads check extension, real MIME type, and `MAX_UPLOAD_SIZE_MB`, and use safe randomized filenames (no path traversal).
- [ ] **Access Control & Data Isolation:** Only admin/staff can upload/delete `official` documents; students can access/delete only their own `personal` documents; `$vectorSearch` applies `documentType` and `ownerId` filters **during** retrieval.
- [ ] **Prompt Injection & Citation Integrity:** Gemini prompts follow **RCTCO**, treat user queries and document chunks as untrusted data, and build citations strictly from verified database chunk metadata.
- [ ] **XSS, Injection, CORS & Rate Limits:** MongoDB queries are sanitized against NoSQL operator injection, CORS uses `CLIENT_ORIGIN`, upload/chat routes are rate-limited, and React avoids `dangerouslySetInnerHTML` with unsanitized content.
- [ ] **Dependency Audit & Clean Tree:** `npm audit` has no unresolved critical/high vulnerabilities, and `git status` shows no `.env`, logs, build artifacts, or temporary uploads.
