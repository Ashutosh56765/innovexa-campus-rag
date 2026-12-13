import { useState } from 'react';
import AuthStatusBanner from '../components/auth/AuthStatusBanner';
import FormField from '../components/auth/FormField';
import PasswordField from '../components/auth/PasswordField';
import { useAuth } from '../hooks/useAuth';
import { validateLoginForm } from '../utils/authValidation';

/**
 * INNOVEXA Sign-In view with inline validation and backend/demo auth integration.
 */
export default function LoginPage({ onSwitchToRegister }) {
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const [formValues, setFormValues] = useState({
    email: '',
    password: '',
    rememberMe: true,
  });
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [status, setStatus] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleFieldChange = (field) => (event) => {
    const value =
      event.target.type === 'checkbox' ? event.target.checked : event.target.value;

    const nextValues = { ...formValues, [field]: value };
    setFormValues(nextValues);
    setStatus(null);
    if (sessionNotice) {
      clearSessionNotice();
    }

    if (touched[field]) {
      const { errors: nextErrors } = validateLoginForm(nextValues);
      setErrors((prev) => ({
        ...prev,
        [field]: nextErrors[field] || '',
      }));
    }
  };

  const handleFieldBlur = (field) => () => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const { errors: nextErrors } = validateLoginForm(formValues);
    setErrors((prev) => ({
      ...prev,
      [field]: nextErrors[field] || '',
    }));
  };

  const handleForgotPassword = () => {
    setStatus({
      type: 'info',
      message:
        'Password reset is not connected to a backend endpoint yet. Contact your campus administrator if you need help accessing your account.',
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setStatus(null);
    setTouched({ email: true, password: true });

    const { errors: validationErrors, isValid } = validateLoginForm(formValues);
    setErrors(validationErrors);
    if (!isValid) {
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await login({
        email: formValues.email,
        password: formValues.password,
        rememberMe: formValues.rememberMe,
      });
      setStatus({
        type: result.isDemo ? 'info' : 'success',
        message: result.message,
      });
    } catch (error) {
      setStatus({
        type: 'error',
        message: error.message || 'Unable to sign in. Please verify your credentials.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="auth-card" aria-labelledby="login-heading">
      <header className="auth-card-header">
        <p className="auth-eyebrow">Member Portal</p>
        <h2 id="login-heading">Welcome back</h2>
        <p className="auth-card-subtitle">
          Sign in to access campus handbooks, exam schedules, and the AI helpdesk.
        </p>
      </header>

      <AuthStatusBanner
        status={status || (sessionNotice ? { type: 'error', message: sessionNotice } : null)}
      />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <FormField
          id="login-email"
          name="email"
          type="email"
          label="Email address"
          placeholder="student@campus.edu"
          autoComplete="email"
          value={formValues.email}
          onChange={handleFieldChange('email')}
          onBlur={handleFieldBlur('email')}
          error={errors.email}
          disabled={isSubmitting}
          required
        />

        <PasswordField
          id="login-password"
          name="password"
          label="Password"
          placeholder="Enter your password"
          autoComplete="current-password"
          value={formValues.password}
          onChange={handleFieldChange('password')}
          onBlur={handleFieldBlur('password')}
          error={errors.password}
          disabled={isSubmitting}
          required
        />

        <div className="auth-options-row">
          <label className="auth-checkbox-label" htmlFor="login-remember">
            <input
              id="login-remember"
              name="rememberMe"
              type="checkbox"
              className="auth-checkbox"
              checked={formValues.rememberMe}
              onChange={handleFieldChange('rememberMe')}
              disabled={isSubmitting}
            />
            <span>Keep me signed in (this browser session)</span>
          </label>

          <button
            type="button"
            className="auth-text-button"
            onClick={handleForgotPassword}
            disabled={isSubmitting}
          >
            Forgot password?
          </button>
        </div>

        <button
          type="submit"
          className="auth-submit-button"
          disabled={isSubmitting}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <span className="auth-spinner" aria-hidden="true" />
              <span>Signing in...</span>
            </>
          ) : (
            <span>Sign In</span>
          )}
        </button>
      </form>

      <footer className="auth-card-footer">
        <p>
          New to INNOVEXA?{' '}
          <button
            type="button"
            className="auth-switch-link"
            onClick={onSwitchToRegister}
            disabled={isSubmitting}
          >
            Create a student account
          </button>
        </p>
      </footer>
    </section>
  );
}
