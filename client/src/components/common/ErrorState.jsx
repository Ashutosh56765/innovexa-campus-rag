import { AlertCircleIcon } from './Icons';

/**
 * Consistent error state panel with accessible alert role and optional retry action.
 */
export default function ErrorState({ title = 'Something went wrong', message, action }) {
  return (
    <div className="ui-error-state" role="alert">
      <div className="ui-state-icon" aria-hidden="true">
        <AlertCircleIcon />
      </div>
      <p className="ui-state-title">{title}</p>
      {message && <p className="ui-state-description">{message}</p>}
      {action}
    </div>
  );
}
