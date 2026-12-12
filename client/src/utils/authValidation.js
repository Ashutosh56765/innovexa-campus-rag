const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

/**
 * Validates an email string and returns an error message or an empty string.
 * @param {string} email
 * @returns {string}
 */
export function validateEmail(email) {
  const trimmed = email.trim();
  if (!trimmed) {
    return 'Email address is required.';
  }
  if (!EMAIL_PATTERN.test(trimmed)) {
    return 'Enter a valid email address (for example, name@campus.edu).';
  }
  return '';
}

/**
 * Validates login form inputs.
 * @param {{ email: string, password: string }} values
 * @returns {{ errors: Record<string, string>, isValid: boolean }}
 */
export function validateLoginForm(values) {
  const errors = {};

  const emailError = validateEmail(values.email);
  if (emailError) {
    errors.email = emailError;
  }

  if (!values.password) {
    errors.password = 'Password is required.';
  }

  return {
    errors,
    isValid: Object.keys(errors).length === 0,
  };
}

/**
 * Validates public student registration form inputs.
 * @param {{
 *   fullName: string,
 *   email: string,
 *   password: string,
 *   confirmPassword: string,
 *   acceptedTerms: boolean
 * }} values
 * @returns {{ errors: Record<string, string>, isValid: boolean }}
 */
export function validateRegisterForm(values) {
  const errors = {};
  const trimmedName = values.fullName.trim();

  if (!trimmedName) {
    errors.fullName = 'Full name is required.';
  } else if (trimmedName.length < 2) {
    errors.fullName = 'Full name must be at least 2 characters.';
  }

  const emailError = validateEmail(values.email);
  if (emailError) {
    errors.email = emailError;
  }

  if (!values.password) {
    errors.password = 'Password is required.';
  } else if (values.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  if (!values.confirmPassword) {
    errors.confirmPassword = 'Please confirm your password.';
  } else if (values.password !== values.confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  if (!values.acceptedTerms) {
    errors.acceptedTerms = 'You must agree to the terms and conditions to register.';
  }

  return {
    errors,
    isValid: Object.keys(errors).length === 0,
  };
}
