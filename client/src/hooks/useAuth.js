import { useContext } from 'react';
import { AuthContext } from '../context/authContextInstance';

/**
 * Accesses the shared AuthContext for JWT authentication and session state.
 */
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return context;
}
