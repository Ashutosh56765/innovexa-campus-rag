/**
 * Inline status alert for mock submission feedback or informational notices.
 * Renders plain text safely without dangerouslySetInnerHTML.
 */
export default function AuthStatusBanner({ status }) {
  if (!status || !status.message) {
    return null;
  }

  const variant = status.type === 'error' ? 'error' : status.type === 'success' ? 'success' : 'info';

  return (
    <div
      className={`auth-banner auth-banner-${variant}`}
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span className="auth-banner-dot" aria-hidden="true" />
      <p className="auth-banner-text">{status.message}</p>
    </div>
  );
}
