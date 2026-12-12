import { CATEGORY_OPTIONS, DOCUMENT_SCOPE_OPTIONS } from '../../utils/chatHelpers';
import { SparklesIcon } from '../common/Icons';

/**
 * Clean SaaS header for the Campus AI Assistant chat panel with scope filters and document link.
 */
export default function ChatHeader({
  filters,
  onFilterChange,
  hasMessages,
  isLoading,
  isDemoMode,
  onClearConversation,
  onNavigateToDocuments,
}) {
  const statusLabel = isLoading
    ? 'Retrieving sources...'
    : isDemoMode
      ? 'Demo Mode · No Backend'
      : 'RAG Grounded';

  const statusClass = isLoading ? 'is-busy' : isDemoMode ? 'is-demo' : '';

  return (
    <header className="chat-header">
      <div className="chat-header-identity">
        <div className="chat-header-avatar" aria-hidden="true">
          <SparklesIcon />
        </div>
        <div className="chat-header-titles">
          <div className="chat-header-title-row">
            <h2 id="campus-chat-heading" className="chat-header-title">
              Campus AI Assistant
            </h2>
            <span className={`chat-status-badge ${statusClass}`}>
              <span className="chat-status-dot" aria-hidden="true" />
              <span>{statusLabel}</span>
            </span>
          </div>
          <p className="chat-header-subtitle">
            Verified answers with page and section citations from campus handbooks and your uploads.
          </p>
        </div>
      </div>

      <div className="chat-header-controls">
        <div className="chat-filter-group">
          <label className="chat-sr-only" htmlFor="chat-scope-filter">
            Document source scope
          </label>
          <select
            id="chat-scope-filter"
            className="chat-filter-select"
            value={filters.documentType}
            onChange={(event) => onFilterChange('documentType', event.target.value)}
            disabled={isLoading}
            aria-label="Filter by document source scope"
          >
            {DOCUMENT_SCOPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <label className="chat-sr-only" htmlFor="chat-category-filter">
            Document category
          </label>
          <select
            id="chat-category-filter"
            className="chat-filter-select"
            value={filters.category}
            onChange={(event) => onFilterChange('category', event.target.value)}
            disabled={isLoading}
            aria-label="Filter by document category"
          >
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="chat-header-actions">
          {hasMessages && (
            <button
              type="button"
              className="chat-secondary-button"
              onClick={onClearConversation}
              disabled={isLoading}
            >
              New Chat
            </button>
          )}
          <button
            type="button"
            className="chat-secondary-button"
            onClick={onNavigateToDocuments}
          >
            View Documents
          </button>
        </div>
      </div>
    </header>
  );
}
