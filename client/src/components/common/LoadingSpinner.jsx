/**
 * Accessible loading indicator with optional label.
 */
export default function LoadingSpinner({ size = 'md', label = '' }) {
  return (
    <span className="saas-loading-inline" role="status" aria-live="polite">
      <span
        className={`ui-spinner ${size === 'lg' ? 'ui-spinner-lg' : ''}`}
        aria-hidden="true"
      />
      {label && <span>{label}</span>}
    </span>
  );
}
