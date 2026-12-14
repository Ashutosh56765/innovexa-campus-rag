import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  clearAuthToken,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from '../services/apiClient';
import { fetchCurrentUser, loginUser, registerUser } from '../services/authService';
import { submitMockLogin, submitMockRegister } from '../services/mockAuthService';
import { AuthContext } from './authContextInstance';

function isAuthEndpointUnavailable(error) {
  return Boolean(error?.isNetworkError || error?.status === 404 || error?.status === 501);
}

/**
 * Manages authenticated user session state, JWT persistence/restoration via `/api/auth/me`,
 * 401 expiration handling, and clearly labeled Demo Mode fallback when `/api/auth` is absent.
 */
export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [isDemoAuth, setIsDemoAuth] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');
  const [isRestoringSession, setIsRestoringSession] = useState(() => Boolean(getAuthToken()));

  const clearSession = useCallback((notice = '') => {
    clearAuthToken();
    setCurrentUser(null);
    setIsDemoAuth(false);
    setSessionNotice(notice);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession('Your session expired or is invalid. Please sign in again.');
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession]);

  useEffect(() => {
    const existingToken = getAuthToken();
    if (!existingToken) {
      return undefined;
    }

    const controller = new AbortController();
    fetchCurrentUser({ signal: controller.signal })
      .then((user) => {
        if (controller.signal.aborted) {
          return;
        }
        if (user) {
          setCurrentUser(user);
          setIsDemoAuth(false);
          setSessionNotice('');
        } else {
          clearAuthToken();
          setCurrentUser(null);
        }
      })
      .catch((error) => {
        if (error?.name === 'AbortError') {
          return;
        }
        setCurrentUser(null);
        if (error?.status === 401 || error?.status === 403) {
          clearAuthToken();
          setSessionNotice('Your previous session expired. Please sign in again.');
        } else {
          setSessionNotice(
            error?.message ||
              'Unable to verify your session with the server right now. Please try again.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRestoringSession(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  const login = useCallback(async ({ email, password, rememberMe }) => {
    setSessionNotice('');

    try {
      const authResult = await loginUser({ email, password });
      if (!authResult.token) {
        throw new Error('Authentication succeeded without a bearer token.');
      }

      setAuthToken(authResult.token, { rememberMe: Boolean(rememberMe) });
      let resolvedUser = authResult.user;
      if (!resolvedUser) {
        resolvedUser = await fetchCurrentUser();
      }
      if (!resolvedUser) {
        clearAuthToken();
        throw new Error('Unable to load authenticated user profile from /api/auth/me.');
      }

      setCurrentUser(resolvedUser);
      setIsDemoAuth(false);
      return {
        isDemo: false,
        message: `Signed in as ${resolvedUser.email}.`,
        user: resolvedUser,
      };
    } catch (error) {
      // Never silently switch to mock auth on real credential/validation failures (400/401/403/etc.).
      if (!isAuthEndpointUnavailable(error) || import.meta.env.PROD) {
  throw error;
}

      const mockResult = await submitMockLogin({ email, rememberMe });
      clearAuthToken();
      setCurrentUser({ ...mockResult.user, isDemo: true });
      setIsDemoAuth(true);
      return {
        isDemo: true,
        message: `Demo Mode: /api/auth/login is unavailable (${error.status ? `HTTP ${error.status}` : 'backend offline'}). Signed into UI preview only.`,
        user: mockResult.user,
      };
    }
  }, []);

  const register = useCallback(async ({ fullName, email, password }) => {
    setSessionNotice('');

    try {
      const authResult = await registerUser({ fullName, email, password });
      if (!authResult.token) {
        throw new Error('Registration succeeded without a bearer token.');
      }

      setAuthToken(authResult.token, { rememberMe: true });
      let resolvedUser = authResult.user;
      if (!resolvedUser) {
        resolvedUser = await fetchCurrentUser();
      }
      if (!resolvedUser) {
        clearAuthToken();
        throw new Error('Unable to load authenticated user profile from /api/auth/me.');
      }

      setCurrentUser(resolvedUser);
      setIsDemoAuth(false);
      return {
        isDemo: false,
        message: `Account created for ${resolvedUser.email}.`,
        user: resolvedUser,
      };
    } catch (error) {
     if (!isAuthEndpointUnavailable(error) || import.meta.env.PROD) {
  throw error;
}

      const mockResult = await submitMockRegister({ fullName, email });
      clearAuthToken();
      setCurrentUser({ ...mockResult.user, isDemo: true });
      setIsDemoAuth(true);
      return {
        isDemo: true,
        message: `Demo Mode: /api/auth/register is unavailable (${error.status ? `HTTP ${error.status}` : 'backend offline'}). Created UI preview session only.`,
        user: mockResult.user,
      };
    }
  }, []);

  const logout = useCallback(() => {
    clearSession('');
  }, [clearSession]);

  const value = useMemo(
    () => ({
      currentUser,
      isAuthenticated: Boolean(currentUser),
      isDemoAuth,
      isRestoringSession,
      sessionNotice,
      login,
      register,
      logout,
      clearSessionNotice: () => setSessionNotice(''),
    }),
    [currentUser, isDemoAuth, isRestoringSession, sessionNotice, login, register, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
