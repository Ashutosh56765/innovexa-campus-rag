import { useEffect } from 'react';
import { XIcon } from './Icons';

/**
 * Accessible SaaS modal dialog with Escape-key and backdrop dismissal.
 */
export default function Modal({
  isOpen,
  title,
  onClose,
  children,
  footer,
  closeDisabled = false,
}) {
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !closeDisabled) {
        onClose?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, closeDisabled, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="ui-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!closeDisabled) {
          onClose?.();
        }
      }}
    >
      <div
        className="ui-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ui-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ui-modal-header">
          <h3 id="ui-modal-title" className="ui-modal-title">
            {title}
          </h3>
          <button
            type="button"
            className="ui-btn ui-btn-ghost ui-btn-sm"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close modal"
          >
            <XIcon />
          </button>
        </div>

        <div className="ui-modal-body">{children}</div>

        {footer && <div className="ui-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
