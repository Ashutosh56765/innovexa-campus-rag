import { useState } from 'react';

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2.25 12s3.5-6.75 9.75-6.75S21.75 12 21.75 12s-3.5 6.75-9.75 6.75S2.25 12 2.25 12Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="12"
        cy="12"
        r="3"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="m3 3 18 18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M10.58 10.58a2 2 0 0 0 2.83 2.83M9.88 5.45A10.4 10.4 0 0 1 12 5.25c6.25 0 9.75 6.75 9.75 6.75a16.7 16.7 0 0 1-3.3 4.2M6.38 6.38C3.83 8.1 2.25 12 2.25 12s3.5 6.75 9.75 6.75c1.5 0 2.87-.34 4.1-.92"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Accessible password input with show/hide toggle and inline validation message.
 */
export default function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  placeholder,
  autoComplete,
  error,
  hint,
  disabled = false,
  required = false,
}) {
  const [visible, setVisible] = useState(false);

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errorId : null, hint ? hintId : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={id}>
        <span>{label}</span>
        {required && (
          <span className="auth-required" aria-hidden="true">
            *
          </span>
        )}
      </label>

      <div className="auth-password-wrapper">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          className={`auth-input auth-input-password ${error ? 'auth-input-error' : ''}`}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          placeholder={placeholder}
          autoComplete={autoComplete}
          disabled={disabled}
          required={required}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy || undefined}
        />

        <button
          type="button"
          className="auth-password-toggle"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          disabled={disabled}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>

      {hint && !error && (
        <p id={hintId} className="auth-hint">
          {hint}
        </p>
      )}

      {error && (
        <p id={errorId} className="auth-error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
