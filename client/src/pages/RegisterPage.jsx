import { useState } from 'react';
import AuthStatusBanner from '../components/auth/AuthStatusBanner';
import FormField from '../components/auth/FormField';
import PasswordField from '../components/auth/PasswordField';
import { useAuth } from '../hooks/useAuth';
import { validateRegisterForm } from '../utils/authValidation';

/**
 * INNOVEXA Public Student Registration view.
 * Role selection is intentionally omitted because public registration assigns `student`.
 */
export default function RegisterPage({ onSwitchToLogin }) {
  const { register } = useAuth();
  const [formValues, setFormValues] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    acceptedTerms: false,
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

    if (touched[field] || (field === 'password' && touched.confirmPassword)) {
      const { errors: nextErrors } = validateRegisterForm(nextValues);
      setErrors((prev) => ({
        ...prev,
        [field]: nextErrors[field] || '',
        ...(field === 'password' && touched.confirmPassword
          ? { confirmPassword: nextErrors.confirmPassword || '' }
          : {}),
      }));
    }
  };

  const handleFieldBlur = (field) => () => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const { errors: nextErrors } = validateRegisterForm(formValues);
    setErrors((prev) => ({
      ...prev,
      [field]: nextErrors[field] || '',
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setStatus(null);
    setTouched({
      fullName: true,
      email: true,
      password: true,
      confirmPassword: true,
      acceptedTerms: true,
    });

    const { errors: validationErrors, isValid } = validateRegisterForm(formValues);
    setErrors(validationErrors);
    if (!isValid) {
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await register({
        fullName: formValues.fullName,
        email: formValues.email,
        password: formValues.password,
      });
      setStatus({
        type: result.isDemo ? 'info' : 'success',
        message: result.message,
      });
    } catch (error) {
      setStatus({
        type: 'error',
        message: error.message || 'Unable to create your student account.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="auth-card" aria-labelledby="register-heading">
      <header className="auth-card-header">
        <p className="auth-eyebrow">Student Onboarding</p>
        <h2 id="register-heading">Create your account</h2>
        <p className="auth-card-subtitle">
          Register with your campus email to start querying official documents and personal study notes.
        </p>
      </header>

      <AuthStatusBanner status={status} />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <FormField
          id="register-full-name"
          name="fullName"
          type="text"
          label="Full name"
          placeholder="Alex Rivera"
          autoComplete="name"
          value={formValues.fullName}
          onChange={handleFieldChange('fullName')}
          onBlur={handleFieldBlur('fullName')}
          error={errors.fullName}
          disabled={isSubmitting}
          required
        />

        <FormField
          id="register-email"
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
          id="register-password"
          name="password"
          label="Password"
          placeholder="Create a password"
          autoComplete="new-password"
          value={formValues.password}
          onChange={handleFieldChange('password')}
          onBlur={handleFieldBlur('password')}
          error={errors.password}
          hint="Use at least 8 characters."
          disabled={isSubmitting}
          required
        />

        <PasswordField
          id="register-confirm-password"
          name="confirmPassword"
          label="Confirm password"
          placeholder="Re-enter your password"
          autoComplete="new-password"
          value={formValues.confirmPassword}
          onChange={handleFieldChange('confirmPassword')}
          onBlur={handleFieldBlur('confirmPassword')}
          error={errors.confirmPassword}
          disabled={isSubmitting}
          required
        />

        <div className="auth-terms-block">
          <label className="auth-checkbox-label auth-terms-label" htmlFor="register-terms">
            <input
              id="register-terms"
              name="acceptedTerms"
              type="checkbox"
              className="auth-checkbox"
              checked={formValues.acceptedTerms}
              onChange={handleFieldChange('acceptedTerms')}
              onBlur={handleFieldBlur('acceptedTerms')}
              aria-invalid={Boolean(errors.acceptedTerms)}
              aria-describedby={errors.acceptedTerms ? 'register-terms-error' : undefined}
              disabled={isSubmitting}
              required
            />
            <span>
              I agree to the institutional acceptable use policy and privacy terms for uploaded campus documents.
            </span>
          </label>

          {errors.acceptedTerms && (
            <p id="register-terms-error" className="auth-error-text" role="alert">
              {errors.acceptedTerms}
            </p>
          )}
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
              <span>Creating account...</span>
            </>
          ) : (
            <span>Create Account</span>
          )}
        </button>
      </form>

      <footer className="auth-card-footer">
        <p>
          Already have an account?{' '}
          <button
            type="button"
            className="auth-switch-link"
            onClick={onSwitchToLogin}
            disabled={isSubmitting}
          >
            Back to Sign In
          </button>
        </p>
      </footer>
    </section>
  );
}
