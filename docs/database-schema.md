# INNOVEXA – Database Schema Outline

> **Status:** Initial outline (MongoDB Atlas collections and Vector Search index definition to be finalized during implementation).

## Database
- **Engine:** MongoDB Atlas
- **Default DB Name:** `innovexa_campus_helpdesk` (configured via `MONGODB_DB_NAME`)

## Planned Collections

### 1. `documents`
Stores metadata for each uploaded institutional document.
- `_id`: ObjectId
- `documentName`: String (sanitized original display name)
- `category`: String (`handbook` | `exam_schedule` | `syllabus` | `circular` | `other`)
- `mimeType`: String
- `fileSizeBytes`: Number
- `pageCount`: Number
- `chunkCount`: Number
- `status`: String (`processing` | `indexed` | `failed`)
- `uploadedAt`: Date
- `updatedAt`: Date
- `documentType`: String (`official` | `personal`)
- `ownerId`: ObjectId | null (student user ID; required for personal documents, null for official documents)
- `uploadedBy`: ObjectId (ID of the authenticated user who uploaded the document)

### 2. `document_chunks`
Stores chunked text, citation coordinates, and Gemini embedding vectors for Atlas Vector Search.
- `_id`: ObjectId
- `documentId`: ObjectId (reference to `documents._id`, indexed)
- `documentName`: String (denormalized for fast citation output)
- `category`: String (filterable field in Atlas Vector Search)
- `pageNumber`: Number (1-based page reference)
- `sectionTitle`: String (detected heading or `"General"`)
- `chunkIndex`: Number
- `content`: String (chunk text)
- `embedding`: Array of Numbers (dimension matching configured Gemini embedding model)
- `documentType`: String (`official` | `personal`)
- `ownerId`: ObjectId | null (copied from the parent document for secure vector filtering)
- `createdAt`: Date

### 3. `chat_logs` (Optional / Planned)
Stores anonymized Q&A audit entries for debugging citation accuracy (if enabled).
- `_id`: ObjectId
- `question`: String
- `answer`: String
- `citations`: Array of `{ documentId, documentName, pageNumber, sectionTitle }`
- `grounded`: Boolean
- `createdAt`: Date
- `userId`: ObjectId (ID of the user who submitted the question)

## MongoDB Atlas Vector Search Index (Planned)
- **Collection:** `document_chunks`
- **Index Name:** Configured via `MONGODB_VECTOR_INDEX_NAME`
- **Vector Field:** `embedding` (cosine similarity, dimensions matching Gemini embedding output)
- **Filter Fields:**  `documentType`, `ownerId`, `category`, `documentId`

Document deletion and ownership: When a document is deleted, all associated chunks must also be deleted. Admin/staff users can delete official documents, while students can delete only their own personal documents. The backend must verify ownership before deletion.