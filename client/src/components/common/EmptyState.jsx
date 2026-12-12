import { FileTextIcon } from './Icons';

/**
 * Consistent empty state panel with icon, title, description, and optional action.
 */
export default function EmptyState({ icon, title, description, action }) {
  const Icon = icon || FileTextIcon;

  return (
    <div className="ui-empty-state">
      <div className="ui-state-icon" aria-hidden="true">
        <Icon />
      </div>
      {title && <p className="ui-state-title">{title}</p>}
      {description && <p className="ui-state-description">{description}</p>}
      {action}
    </div>
  );
}
