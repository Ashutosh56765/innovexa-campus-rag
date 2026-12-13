import { apiRequest } from './apiClient';


function extractAuthPayload(response) {
  if (!response || typeof response !== 'object') {
    return { token: '', user: null };
  }

  // Backend wraps authentication data inside response.data
  const data =
    response.data && typeof response.data === 'object'
      ? response.data
      : response;

  const token =
    typeof data.token === 'string' && data.token.trim()
      ? data.token.trim()
      : typeof data.accessToken === 'string' && data.accessToken.trim()
        ? data.accessToken.trim()
        : '';

  const rawUser =
    data.user && typeof data.user === 'object'
      ? data.user
      : null;

  if (!rawUser) {
    return { token, user: null };
  }

  return {
    token,
    user: {
      id: rawUser.id || rawUser._id || '',
      fullName: rawUser.fullName || rawUser.name || '',
      email: rawUser.email || '',
      role: rawUser.role || 'student',
    },
  };
}

/**
 * Registers a student account via `POST /api/auth/register`.
 * Role is never sent from the client; backend assigns `student`.
 * @param {{ fullName: string, email: string, password: string, signal?: AbortSignal }} params
 */
export async function registerUser({ fullName, email, password, signal }) {
  const data = await apiRequest('/auth/register', {
    method: 'POST',
    body: {
      name: fullName.trim(),
      email: email.trim().toLowerCase(),
      password,
    },
    includeAuth: false,
    notifyOnUnauthorized: false,
    signal,
  });

  return extractAuthPayload(data);
}

/**
 * Authenticates a user via `POST /api/auth/login`.
 * @param {{ email: string, password: string, signal?: AbortSignal }} params
 */
export async function loginUser({ email, password, signal }) {
  const data = await apiRequest('/auth/login', {
    method: 'POST',
    body: {
      email: email.trim().toLowerCase(),
      password,
    },
    includeAuth: false,
    notifyOnUnauthorized: false,
    signal,
  });

  return extractAuthPayload(data);
}

/**
 * Retrieves the currently authenticated user profile via `GET /api/auth/me`.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchCurrentUser({ signal } = {}) {
  const data = await apiRequest('/auth/me', {
    method: 'GET',
    includeAuth: true,
    notifyOnUnauthorized: false,
    signal,
  });

  const payload = extractAuthPayload(data);
  if (payload.user) {
    return payload.user;
  }

  if (data && typeof data === 'object' && (data.email || data.id || data._id)) {
    return {
      id: data.id || data._id || '',
      fullName: data.fullName || data.name || '',
      email: data.email || '',
      role: data.role || 'student',
    };
  }

  return null;
}

/**
 * Checks backend API availability via `GET /api/health`.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function checkApiHealth({ signal } = {}) {
  return apiRequest('/health', {
    method: 'GET',
    includeAuth: false,
    notifyOnUnauthorized: false,
    signal,
  });
}
