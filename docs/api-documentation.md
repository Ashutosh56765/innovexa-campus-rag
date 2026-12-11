# INNOVEXA – API Documentation Outline

> **Status:** Initial outline (endpoint contracts to be finalized during backend implementation).

## Base URL
- Development placeholder: `http://localhost:5000/api`

## 1. Health Check

### `GET /api/health`
- **Purpose:** Verify API availability and database readiness.
- **Response:** `{ status, timestamp }`

## 2. Document Management

INNOVEXA supports two types of document uploads:

- **Official college documents:** Uploaded by authenticated admin/staff users and made available to all students.
- **Personal student documents:** Uploaded by authenticated students for their own private question-answering sessions. Each student can access and manage only their own personal documents.

### `POST /api/documents`
- **Purpose:** Upload and index an official college document or a personal student document.
- **Authorization:** Authenticated users.
- **Request:** `multipart/form-data`
  - `file` (required): PDF/DOCX/TXT as configured.
  - `category` (optional): Handbook, exam schedule, syllabus, circular, or other.
  - `title` (optional): Document title.
  - `documentType` (required): `official` or `personal`.
- **Access rules:**
  - Only admin/staff users can upload `official` documents.
  - Authenticated students can upload `personal` documents.
  - The backend assigns ownership and enforces access permissions. Clients cannot choose or impersonate another user's identity.
- **Response:** `{ documentId, documentName, documentType, category, pageCount, chunkCount, status }`

### `GET /api/documents`
- **Purpose:** List available official college documents and the current student's own personal documents.
- **Query Params:** Optional `documentType`, `category`, pagination (`page`, `limit`).
- **Access rules:**
  - Students can view official documents and only their own personal documents.
  - Admin/staff users can manage official documents and access permissions according to their role.
- **Response:** `{ documents: [...], pagination }`

### `DELETE /api/documents/:id`
- **Purpose:** Remove a document and all associated vector chunks from MongoDB Atlas.
- **Authorization and access rules:**
  - Admin/staff users can delete official college documents.
  - Students can delete only their own personal documents.
  - Users cannot delete another student's personal documents.
- **Response:** `{ deletedDocumentId, deletedChunksCount }`

## 3. AI Helpdesk Chat (RAG)

### `POST /api/chat`
- **Purpose:** Submit a question and receive an answer grounded in official college documents, personal student uploads, or both.
- **Authorization:** Authenticated users.
- **Request:**
  ```json
  {
    "question": "What is the attendance requirement?",
    "filters": {
      "documentType": "official",
      "category": "handbook",
      "documentIds": []
    }
  }
  ```
- **Retrieval and access rules:**
  - Students can retrieve information from official college documents and their own personal uploads.
  - Admin/staff users can retrieve official documents and documents they are authorized to access.
  - The backend must enforce document ownership and permissions during vector retrieval.
  - A user's personal document content must never be exposed to another user.
  - When no document type is specified, retrieval may search both permitted official and personal sources.
- **Response:**
  ```json
  {
    "answer": "Grounded response text",
    "grounded": true,
    "citations": [
      {
        "documentId": "...",
        "documentName": "Academic_Handbook_2026.pdf",
        "documentType": "official",
        "pageNumber": 14,
        "sectionTitle": "Attendance Policy",
        "snippet": "..."
      }
    ]
  }
  ```
- **Insufficient information:** If retrieved documents do not contain enough relevant information, return an explicit insufficient-information answer, set `grounded` to `false`, and return an empty citations array.

## 4. Standard Error Format (Planned)

All API errors use a consistent response structure:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable error summary"
  }
}
```

### Planned HTTP Status Codes
- `400` – Invalid request or validation error.
- `401` – Authentication required.
- `403` – Insufficient permissions.
- `404` – Document or resource not found.
- `413` – Uploaded file exceeds the size limit.
- `429` – Rate limit exceeded.
- `500` – Unexpected server error.

## 5. Security Requirements
- Authentication is required for document uploads, deletion, and chat access.
- Admin/staff authorization is required for official document uploads and deletion.
- Students can manage only their own personal documents.
- Backend authorization must be enforced on every document operation and during vector retrieval.
- Personal document data and citations must remain private to their owner.
- Validate request payloads, document types, file signatures, MIME types, extensions, and upload sizes.
- Never expose API keys, database credentials, or internal error details to the client.

> **Note:** These are planned API contracts. Exact authentication mechanisms, request schemas, response fields, and implementation details will be finalized during backend development.