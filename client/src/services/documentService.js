import {
  getFileTypeLabel,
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
    }
  );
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
    const data = await apiRequest(path, {
      method: 'GET',
      signal,
    });

    const rawDocuments = Array.isArray(data?.documents) ? data.documents : [];
    return {
      documents: rawDocuments
        .filter((item) => item && typeof item === 'object')
        .map(normalizeDocumentRecord)
        .filter((doc) => Boolean(doc.documentId)),
      pagination: data?.pagination || null,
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
    const data = await apiRequest('/documents', {
      method: 'POST',
      body: formData,
      signal,
    });

    if (!data || !data.documentId) {
      throw new DocumentApiError('The document upload API returned an unexpected response.', {
        code: 'INVALID_RESPONSE',
      });
    }

    return normalizeDocumentRecord({
      ...data,
      fileSizeBytes: data.fileSizeBytes ?? file.size,
      mimeType: data.mimeType || file.type,
      uploadedAt: data.uploadedAt || new Date().toISOString(),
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
    const data = await apiRequest(`/documents/${safeId}`, {
      method: 'DELETE',
      signal,
    });

    return {
      deletedDocumentId: data?.deletedDocumentId || documentId,
      deletedChunksCount: typeof data?.deletedChunksCount === 'number' ? data.deletedChunksCount : 0,
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw toDocumentApiError(error);
  }
}
