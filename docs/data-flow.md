# INNOVEXA – Data Flow Outline

> **Status:** Initial outline (pending project structure review before implementation).

## 1. Document Ingestion & Indexing Flow
1. **Upload:** Admin/staff can upload official college documents, while authenticated students can upload their own personal PDFs, DOCX, or TXT files through `POST /api/documents`.

2. **Authorization & Validation:** The backend verifies the user's role and permissions. It assigns `uploadedBy` from the authenticated user and sets `ownerId` for personal documents. It validates MIME type, file extension, and size before storing a sanitized temporary file in `server/uploads/`.

3. **Extraction & Chunking:** Document parser extracts text page-by-page and identifies section headings when available, splitting content into overlapping chunks tagged with:
   - `documentId` and `documentName`
   - `documentType` (`official` or `personal`)
   - `ownerId` (null for official documents; authenticated student ID for personal documents)
   - `category`
   - `pageNumber`
   - `sectionTitle`
   - `chunkIndex`
4. **Embedding Generation:** Server sends chunk text batches to the Google Gemini embedding model to produce vector embeddings.
5. **Persistence & Cleanup:** Document metadata and vector-indexed chunks are saved to MongoDB Atlas; the temporary file in `server/uploads/` is deleted.

If extraction, embedding generation, or database persistence fails, the server must handle the error safely, clean up temporary files, and avoid leaving incomplete document records or chunks.

## 2. Student Question-Answering (RAG) Flow
1. **Query Submission:** Student submits a natural-language question via `POST /api/chat`.
2. **Input Validation:** Server validates query length, optional document/category filters, and rate limits.
3. **Query Embedding:** Server generates an embedding for the student's question using the same Google Gemini embedding model.
4. **Access-Controlled Vector Retrieval:** Server executes a MongoDB Atlas `$vectorSearch` aggregation against the chunk collection. Students can retrieve official documents and only their own personal documents. Admin/staff access follows their authorized permissions. Ownership and document-type filters must be applied during vector retrieval, not after retrieving results.
5. **Grounded Synthesis (RCTCO):** Server constructs an RCTCO-structured prompt containing only the retrieved chunks and strict grounding constraints, then calls the Google Gemini generation model.
6. **Citation Assembly & Response:** Server returns the generated answer alongside verified citations (`documentName`, `pageNumber`, `sectionTitle`, excerpt snippet). If no relevant context meets threshold, the server returns an explicit "insufficient information in uploaded documents" response.

Citations must be assembled from the metadata of the retrieved database chunks, not invented by the Gemini response. If the generated answer cannot be reliably linked to retrieved sources, the server must return an insufficient-information response.