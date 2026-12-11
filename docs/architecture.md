# INNOVEXA – System Architecture Outline

> **Status:** Initial outline (pending project structure review before implementation).

## 1. Architectural Overview
INNOVEXA follows a modular MERN + RAG architecture separating presentation (`client/`), API and retrieval orchestration (`server/`), vector storage (MongoDB Atlas Vector Search), and LLM/embedding inference (Google Gemini API).

```text
[React + Vite Client] ---> [Express.js REST API] ---> [MongoDB Atlas + Vector Search]
                                   |
                                   +---> [Google Gemini API (Embeddings & Generation)]
```

## 2. Frontend Architecture (`client/src/`)
- `assets/`: Static branding, icons, and global styling.
- `components/`: Reusable UI components (document uploader, chat message thread, citation badge/drawer, document list).
- `pages/`: Top-level views (Helpdesk Chat, Document Management).
- `services/`: Typed/structured HTTP clients communicating with Express endpoints.
- `hooks/`: Custom hooks managing chat state, upload progress, and polling/status.
- `context/`: Shared application state across views.
- `utils/`: Client-side validation and citation formatting utilities.
- Document uploader supports official uploads by admin/staff and personal uploads by students.
- Document list separates official documents from the student's own personal documents.
## 3. Backend Architecture (`server/`)
- `config/`: Environment loader, MongoDB Atlas connection manager, Gemini SDK initialization.
- `routes/`: Versioned API routing (`/api/documents`, `/api/chat`, `/api/health`).
- `controllers/`: Request/response handling delegating to services.
- `services/`:
  - Document parsing & page/section metadata extraction
  - Text chunking preserving page and section boundaries
  - Gemini embedding generation
  - Atlas `$vectorSearch` retrieval
  - RCTCO-grounded Gemini answer synthesis with citations
  - Authentication and role-based document authorization.
- Ownership-aware vector retrieval, ensuring students can retrieve only official documents and their own personal documents.
- `models/`: Document metadata and embedded chunk schemas, including documentType, ownerId, and uploadedBy where applicable.

- `middleware/`: Input validation, upload validation, rate limiting, and error handling.
- `utils/`: Shared text sanitization and citation mapping helpers.
- `uploads/`: Ephemeral staging directory cleaned up after ingestion.

## 4. Non-Functional Design Goals
- **Traceability:** Every generated answer maps directly to stored chunk metadata (`documentName`, `pageNumber`, `sectionTitle`).
- **Concurrency for 5-Member Team:** Clear directory ownership between UI, API routes/controllers, RAG services, database models, and tests.
- **Security:** Environment-isolated secrets, strict upload validation, and prompt-injection resilience.
- Document Privacy: Official documents are available to authorized students, while personal documents are accessible only to their owners.
- Access-Controlled Retrieval: Ownership and document-type filters must be applied during vector retrieval, not merely after retrieving results.