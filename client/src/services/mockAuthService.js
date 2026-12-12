/**
 * Mock authentication handlers for Milestone 1 & Milestone 2 UI transitions.
 * Intentionally separated from future real HTTP services in client/src/services/.
 * Does not call backend APIs and never persists credentials or tokens.
 */

const MOCK_LATENCY_MS = 650;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatDisplayNameFromEmail(email) {
  const localPart = email.split('@')[0] || 'Student';
  const words = localPart
    .split(/[._-]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (words.length === 0) {
    return 'Campus Student';
  }

  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Simulates a sign-in request without calling a backend endpoint.
 * @param {{ email: string, rememberMe: boolean }} payload
 * @returns {Promise<{ message: string, user: { fullName: string, email: string, role: string } }>}
 */
export async function submitMockLogin({ email, rememberMe }) {
  await delay(MOCK_LATENCY_MS);

  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.startsWith('error@')) {
    throw new Error('Simulated sign-in error: invalid credentials preview.');
  }

  const rememberNote = rememberMe
    ? ' "Remember me" was checked (visual preview only).'
    : '';

  return {
    message: `Mock sign-in succeeded for ${normalizedEmail}.${rememberNote} Backend authentication will be connected in a later milestone.`,
    user: {
      fullName: formatDisplayNameFromEmail(normalizedEmail),
      email: normalizedEmail,
      role: 'student',
    },
  };
}

/**
 * Simulates a public student registration request without calling a backend endpoint.
 * Public registration does not accept a role from the client; the backend assigns `student`.
 * @param {{ fullName: string, email: string }} payload
 * @returns {Promise<{ message: string, user: { fullName: string, email: string, role: string } }>}
 */
export async function submitMockRegister({ fullName, email }) {
  await delay(MOCK_LATENCY_MS);

  const trimmedName = fullName.trim();
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.startsWith('error@')) {
    throw new Error('Simulated registration error: unable to create account preview.');
  }

  return {
    message: `Mock registration succeeded for ${trimmedName} (${normalizedEmail}). Your student account will be activated once backend authentication is connected.`,
    user: {
      fullName: trimmedName,
      email: normalizedEmail,
      role: 'student',
    },
  };
}
