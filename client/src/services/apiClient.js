const DEFAULT_API_BASE_URL = 'http://localhost:5000/api';
const TOKEN_STORAGE_KEY = 'innovexa_auth_token';

let memoryToken = '';
let unauthorizedListener = null;

/**
 * Resolves the public backend API base URL from Vite environment variables.
 * @returns {string}
 */
export function getApiBaseUrl() {
  const configured = import.meta.env?.VITE_API_BASE_URL;
  const baseUrl =
    typeof configured === 'string' && configured.trim()
      ? configured.trim()
      : DEFAULT_API_BASE_URL;
  return baseUrl.replace(/\/+$/, '');
}

/**
 * Registers a callback invoked when a protected endpoint returns HTTP 401.
 * @param {((error: ApiError) => void) | null} listener
 */
export function setUnauthorizedHandler(listener) {
  unauthorizedListener = typeof listener === 'function' ? listener : null;
}

export function getAuthToken() {
  if (memoryToken) {
    return memoryToken;
  }
  try {
    const stored = window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
    memoryToken = stored;
    return stored;
  } catch {
    return '';
  }
}

export function setAuthToken(token, { rememberMe = true } = {}) {
  const normalized = typeof token === 'string' ? token.trim() : '';
  memoryToken = normalized;
  try {
    if (normalized && rememberMe) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, normalized);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

export function clearAuthToken() {
  memoryToken = '';
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

export class ApiError extends Error {
  constructor(
    message,
    {
      status = 0,
      code = 'API_ERROR',
      isNetworkError = false,
      isServiceUnavailable = false,
      details = null,
    } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.isNetworkError = isNetworkError;
    this.isServiceUnavailable = isServiceUnavailable || status === 503;
    this.details = details;
  }
}

function getDefaultHttpErrorMessage(status) {
  switch (status) {
    case 400:
      return 'The request could not be validated. Please review your input.';
    case 401:
      return 'Your session has expired or requires authentication. Please sign in again.';
    case 403:
      return 'You do not have permission to perform this action.';
    case 404:
      return 'The requested API resource was not found.';
    case 413:
      return 'The uploaded file exceeds the 10 MB size limit.';
    case 429:
      return 'Too many requests were sent. Please wait a moment and try again.';
    case 503:
      return 'The backend service is temporarily unavailable (503). Please try again shortly.';
    default:
      if (status >= 500) {
        return 'The server encountered an unexpected error. Please try again later.';
      }
      return 'Unable to complete the API request.';
  }
}

async function parseErrorBody(response, fallbackMessage) {
  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  const code =
    typeof data?.error?.code === 'string' && data.error.code.trim()
      ? data.error.code.trim()
      : 'HTTP_ERROR';

  const message =
    typeof data?.error?.message === 'string' && data.error.message.trim()
      ? data.error.message.trim()
      : typeof data?.message === 'string' && data.message.trim()
        ? data.message.trim()
        : fallbackMessage;

  const details =
    data?.data && typeof data.data === 'object' ? data.data : null;

  return { code, message, details };
}

/**
 * Executes an HTTP request against the configured backend API with centralized
 * JWT Bearer header injection and normalized error handling.
 *
 * @param {string} path
 * @param {{
 *   method?: string,
 *   body?: unknown,
 *   headers?: Record<string, string>,
 *   signal?: AbortSignal,
 *   includeAuth?: boolean,
 *   notifyOnUnauthorized?: boolean
 * }} [options]
 */
export async function apiRequest(
  path,
  {
    method = 'GET',
    body,
    headers = {},
    signal,
    includeAuth = true,
    notifyOnUnauthorized = true,
  } = {}
) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${getApiBaseUrl()}${normalizedPath}`;
  const requestHeaders = { ...headers };

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  let requestBody = body;

  if (body !== undefined && !isFormData && typeof body !== 'string') {
    requestHeaders['Content-Type'] = requestHeaders['Content-Type'] || 'application/json';
    requestBody = JSON.stringify(body);
  }

  if (includeAuth) {
    const token = getAuthToken();
    if (token && !requestHeaders.Authorization) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: requestBody,
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }

    throw new ApiError(
      `Unable to reach the backend server at ${url}. Verify the server is running or use Demo Mode.`,
      {
        status: 0,
        code: 'API_UNREACHABLE',
        isNetworkError: true,
      }
    );
  }

  if (!response.ok) {
    const parsed = await parseErrorBody(
      response,
      getDefaultHttpErrorMessage(response.status)
    );
    const apiError = new ApiError(parsed.message, {
      status: response.status,
      code: parsed.code,
      isServiceUnavailable: response.status === 503,
      details: parsed.details,
    });

    if (response.status === 401 && notifyOnUnauthorized && unauthorizedListener) {
      unauthorizedListener(apiError);
    }

    throw apiError;
  }

  if (response.status === 204) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
}
