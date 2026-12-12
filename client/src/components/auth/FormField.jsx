/**
 * Accessible text/email input field with label, hint, and inline validation message.
 */
export default function FormField({
  id,
  name,
  label,
  type = 'text',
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

      <input
        id={id}
        name={name}
        type={type}
        className={`auth-input ${error ? 'auth-input-error' : ''}`}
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
