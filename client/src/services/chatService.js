import { ApiError, apiRequest } from './apiClient';

export class ChatApiError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'ChatApiError';
  }
}

function buildFilterPayload(filters = {}) {
  const nextFilters = {};

  if (filters.documentType && filters.documentType !== 'all') {
    nextFilters.documentType = filters.documentType;
  }

  if (filters.category && filters.category !== 'all') {
    nextFilters.category = filters.category;
  }

  if (Array.isArray(filters.documentIds) && filters.documentIds.length > 0) {
    nextFilters.documentIds = filters.documentIds;
  }

  return nextFilters;
}

function normalizeCitations(rawCitations) {
  if (!Array.isArray(rawCitations)) {
    return [];
  }

  return rawCitations
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => ({
      documentId: typeof item.documentId === 'string' ? item.documentId : `citation-${index}`,
      documentName:
        typeof item.documentName === 'string' && item.documentName.trim()
          ? item.documentName.trim()
          : 'Campus Document',
      documentType: item.documentType === 'personal' ? 'personal' : 'official',
      pageNumber: typeof item.pageNumber === 'number' ? item.pageNumber : null,
      sectionTitle:
        typeof item.sectionTitle === 'string' && item.sectionTitle.trim()
          ? item.sectionTitle.trim()
          : 'General',
      snippet: typeof item.snippet === 'string' ? item.snippet.trim() : '',
    }));
}

/**
 * Submits a natural-language question to the backend RAG endpoint (`POST /api/chat`).
 * Never generates or substitutes fake AI answers when the backend returns an HTTP error (e.g., 503).
 *
 * @param {{
 *   question: string,
 *   filters?: { documentType?: string, category?: string, documentIds?: string[] },
 *   signal?: AbortSignal
 * }} params
 */
export async function sendChatQuestion({ question, filters = {}, signal }) {
  const payload = {
    question,
    filters: buildFilterPayload(filters),
  };

  let response;
  try {
    response = await apiRequest('/chat', {
      method: 'POST',
      body: payload,
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }

    const message =
      error?.status === 503
        ? error.message ||
          'The AI Helpdesk RAG service is currently unavailable (503). Please try again once backend RAG services are configured.'
        : error?.message || 'Unable to complete the helpdesk request.';

    throw new ChatApiError(message, {
      status: error?.status ?? 0,
      code: error?.code || 'CHAT_REQUEST_FAILED',
      isNetworkError: Boolean(error?.isNetworkError),
      isServiceUnavailable: Boolean(error?.isServiceUnavailable || error?.status === 503),
    });
  }

  const data =
    response && typeof response === 'object' && response.data && typeof response.data === 'object'
      ? response.data
      : response;

  if (!data || typeof data.answer !== 'string') {
    throw new ChatApiError('The helpdesk API returned an unexpected response format.', {
      status: 200,
      code: 'INVALID_RESPONSE',
    });
  }

  return {
    answer: data.answer,
    grounded: Boolean(data.grounded),
    citations: normalizeCitations(data.citations),
  };
}
