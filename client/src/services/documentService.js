import {
  getFileTypeLabel,
  MAX_UPLOAD_FILES,
  sanitizeDisplayFilename,
} from '../utils/documentValidation';
import { ApiError, apiRequest } from './apiClient';

export class DocumentApiError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'DocumentApiError';
  }
}

function toDocumentApiError(error) {
  if (error instanceof DocumentApiError) {
    return error;
  }

  return new DocumentApiError(
    error?.message || 'Unable to complete the document request.',
    {
      status: error?.status ?? 0,
      code: error?.code || 'DOCUMENT_REQUEST_FAILED',
      isNetworkError: Boolean(error?.isNetworkError),
      isServiceUnavailable: Boolean(error?.isServiceUnavailable),
      details: error?.details || null,
    }
  );
}

function unwrapDataPayload(response) {
  if (!response || typeof response !== 'object') {
    return null;
  }
  return response.data && typeof response.data === 'object' ? response.data : response;
}

function normalizeDocumentRecord(raw = {}) {
  const rawName = raw.documentName || raw.title || raw.filename || 'Campus Document';
  const documentName = sanitizeDisplayFilename(rawName);
  const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType : '';

  return {
    documentId: String(raw.documentId || raw._id || raw.id || ''),
    documentName,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : documentName,
    documentType: raw.documentType === 'official' ? 'official' : 'personal',
    category: typeof raw.category === 'string' && raw.category.trim() ? raw.category : 'other',
    mimeType,
    fileTypeLabel: getFileTypeLabel(documentName, mimeType),
    fileSizeBytes: typeof raw.fileSizeBytes === 'number' ? raw.fileSizeBytes : null,
    pageCount: typeof raw.pageCount === 'number' ? raw.pageCount : null,
    chunkCount: typeof raw.chunkCount === 'number' ? raw.chunkCount : null,
    status: typeof raw.status === 'string' ? raw.status : 'indexed',
    uploadedAt: raw.uploadedAt || raw.createdAt || null,
    isDemo: false,
    isDemoPreview: false,
  };
}

/**
 * Fetches available official documents and the student's own personal documents (`GET /api/documents`).
 * @param {{
 *   documentType?: string,
 *   category?: string,
 *   page?: number,
 *   limit?: number,
 *   signal?: AbortSignal
 * }} [params]
 */
export async function fetchDocuments({ documentType, category, page, limit, signal } = {}) {
  const searchParams = new URLSearchParams();
  if (documentType && documentType !== 'all') {
    searchParams.set('documentType', documentType);
  }
  if (category && category !== 'all') {
    searchParams.set('category', category);
  }
  if (typeof page === 'number') {
    searchParams.set('page', String(page));
  }
  if (typeof limit === 'number') {
    searchParams.set('limit', String(limit));
  }

  const query = searchParams.toString();
  const path = `/documents${query ? `?${query}` : ''}`;

  try {
    const response = await apiRequest(path, {
      method: 'GET',
      signal,
    });
    const payload = unwrapDataPayload(response);

    const rawDocuments = Array.isArray(payload?.documents) ? payload.documents : [];
    return {
      documents: rawDocuments
        .filter((item) => item && typeof item === 'object')
        .map(normalizeDocumentRecord)
        .filter((doc) => Boolean(doc.documentId)),
      pagination: payload?.pagination || null,
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw toDocumentApiError(error);
  }
}

/**
 * Uploads a single document (`POST /api/documents`) as `multipart/form-data`.
 * Matches `docs/api-documentation.md`: fields `file`, `documentType`, optional `category` and `title`.
 * @param {{
 *   file: File,
 *   documentType?: 'personal' | 'official',
 *   category?: string,
 *   title?: string,
 *   signal?: AbortSignal
 * }} params
 */
export async function uploadDocumentFile({
  file,
  documentType = 'personal',
  category = 'other',
  title,
  signal,
}) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('documentType', documentType);
  if (category && category !== 'all') {
    formData.append('category', category);
  }
  if (typeof title === 'string' && title.trim()) {
    formData.append('title', title.trim());
  }

  try {
    const response = await apiRequest('/documents', {
      method: 'POST',
      body: formData,
      signal,
    });
    const payload = unwrapDataPayload(response);

    if (!payload || !payload.documentId) {
      throw new DocumentApiError('The document upload API returned an unexpected response.', {
        code: 'INVALID_RESPONSE',
      });
    }

    return normalizeDocumentRecord({
      ...payload,
      fileSizeBytes: payload.fileSizeBytes ?? file.size,
      mimeType: payload.mimeType || file.type,
      uploadedAt: payload.uploadedAt || new Date().toISOString(),
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw toDocumentApiError(error);
  }
}

/**
 * Uploads up to 10 documents (`POST /api/documents`) in a single `multipart/form-data` request
 * using the `files` field and returns per-file results for partial-failure handling.
 * @param {{
 *   files: File[],
 *   documentType?: 'personal' | 'official',
 *   category?: string,
 *   signal?: AbortSignal
 * }} params
 */
export async function uploadDocumentFiles({
  files,
  documentType = 'personal',
  category = 'other',
  signal,
}) {
  const fileArray = Array.from(files || []);
  if (fileArray.length === 0) {
    throw new DocumentApiError('Please select at least one document to upload.', {
      status: 400,
      code: 'FILE_REQUIRED',
    });
  }

  if (fileArray.length > MAX_UPLOAD_FILES) {
    throw new DocumentApiError(
      `A maximum of ${MAX_UPLOAD_FILES} files can be uploaded at once.`,
      {
        status: 400,
        code: 'TOO_MANY_FILES',
      }
    );
  }

  const formData = new FormData();
  for (const file of fileArray) {
    formData.append('files', file);
  }
  formData.append('documentType', documentType);
  if (category && category !== 'all') {
    formData.append('category', category);
  }

  try {
    const response = await apiRequest('/documents', {
      method: 'POST',
      body: formData,
      signal,
    });
    const payload = unwrapDataPayload(response);

    if (payload && Array.isArray(payload.results)) {
      const results = payload.results.map((entry, idx) => {
        const sourceFile = fileArray[idx];
        const normalizedDoc = entry?.document
          ? normalizeDocumentRecord({
              ...entry.document,
              fileSizeBytes: entry.document.fileSizeBytes ?? sourceFile?.size,
              mimeType: entry.document.mimeType || sourceFile?.type,
              uploadedAt: entry.document.uploadedAt || new Date().toISOString(),
            })
          : null;

        return {
          fileName: sanitizeDisplayFilename(
            entry?.fileName || normalizedDoc?.documentName || sourceFile?.name || 'Document'
          ),
          status: normalizedDoc ? normalizedDoc.status : 'failed',
          document: normalizedDoc,
          error: entry?.error || null,
        };
      });

      const documents = results.map((r) => r.document).filter(Boolean);
      return {
        results,
        documents,
        summary: payload.summary || {
          total: results.length,
          succeeded: documents.length,
          failed: results.length - documents.length,
        },
      };
    }

    if (payload && payload.documentId) {
      const sourceFile = fileArray[0];
      const normalizedDoc = normalizeDocumentRecord({
        ...payload,
        fileSizeBytes: payload.fileSizeBytes ?? sourceFile?.size,
        mimeType: payload.mimeType || sourceFile?.type,
        uploadedAt: payload.uploadedAt || new Date().toISOString(),
      });
      return {
        results: [
          {
            fileName: normalizedDoc.documentName,
            status: normalizedDoc.status,
            document: normalizedDoc,
            error: null,
          },
        ],
        documents: [normalizedDoc],
        summary: { total: 1, succeeded: 1, failed: 0 },
      };
    }

    throw new DocumentApiError('The document upload API returned an unexpected response.', {
      code: 'INVALID_RESPONSE',
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw toDocumentApiError(error);
  }
}

/**
 * Deletes an owned personal document or authorized official document (`DELETE /api/documents/:id`).
 * @param {string} documentId
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function deleteDocumentById(documentId, { signal } = {}) {
  const safeId = encodeURIComponent(String(documentId));

  try {
    const response = await apiRequest(`/documents/${safeId}`, {
      method: 'DELETE',
      signal,
    });
    const payload = unwrapDataPayload(response);

    return {
      deletedDocumentId: payload?.deletedDocumentId || documentId,
      deletedChunksCount:
        typeof payload?.deletedChunksCount === 'number' ? payload.deletedChunksCount : 0,
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw toDocumentApiError(error);
  }
}
