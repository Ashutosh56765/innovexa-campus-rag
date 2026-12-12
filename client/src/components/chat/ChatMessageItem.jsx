import { useState } from 'react';
import { formatCitationLocation, formatMessageTime } from '../../utils/chatHelpers';
import { FileTextIcon, SparklesIcon } from '../common/Icons';

function renderPlainTextParagraphs(content) {
  const paragraphs = String(content || '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) {
    return <p className="chat-bubble-paragraph">{content}</p>;
  }

  return paragraphs.map((paragraph, index) => (
    <p key={`${index}-${paragraph.slice(0, 16)}`} className="chat-bubble-paragraph">
      {paragraph}
    </p>
  ));
}

/**
 * Renders a single user message (right-aligned) or AI assistant message (left-aligned).
 * All message content and document snippets are rendered safely as plain text.
 */
export default function ChatMessageItem({ message, onRetry, isLoading }) {
  const [expandedCitationKey, setExpandedCitationKey] = useState(null);
  const isUser = message.role === 'user';
  const timeLabel = formatMessageTime(message.createdAt);

  const attachmentStatusLabel = (status) => {
    if (status === 'uploading') {
      return 'Uploading...';
    }
    if (status === 'demo_preview') {
      return 'Demo Preview · Not Uploaded';
    }
    if (status === 'failed') {
      return 'Upload Failed';
    }
    return 'Indexed';
  };

  if (isUser) {
    return (
      <article className="chat-message-row is-user" aria-label="Your message">
        <div className="chat-message-stack is-user">
          <div className="chat-bubble is-user">
            {message.attachment && (
              <div className="chat-user-attachment">
                <FileTextIcon />
                <span className="chat-user-attachment-name">
                  {message.attachment.fileName}
                </span>
                <span className="chat-user-attachment-meta">
                  {message.attachment.fileTypeLabel} · {message.attachment.fileSizeLabel}
                </span>
                <span
                  className={`chat-user-attachment-status is-${message.attachment.status}`}
                >
                  {attachmentStatusLabel(message.attachment.status)}
                </span>
              </div>
            )}
            <div className="chat-bubble-text">{renderPlainTextParagraphs(message.content)}</div>
          </div>
          {timeLabel && <span className="chat-message-time">{timeLabel}</span>}
        </div>
      </article>
    );
  }

  return (
    <article className="chat-message-row is-assistant" aria-label="Campus AI Assistant message">
      <div className="chat-assistant-avatar" aria-hidden="true">
        <SparklesIcon />
      </div>

      <div className="chat-message-stack is-assistant">
        <div className="chat-assistant-meta">
          <span className="chat-assistant-name">Campus AI Assistant</span>
          {!message.isError && (
            <span
              className={`chat-grounding-pill ${
                message.isDemo
                  ? 'is-demo'
                  : message.grounded
                    ? 'is-grounded'
                    : 'is-ungrounded'
              }`}
            >
              {message.isDemo
                ? 'Demo Preview · Not Real AI'
                : message.grounded
                  ? 'Verified Sources'
                  : 'Insufficient Context'}
            </span>
          )}
          {timeLabel && <span className="chat-message-time">{timeLabel}</span>}
        </div>

        {message.isError ? (
          <div className="chat-bubble is-error" role="alert">
            <p className="chat-error-title">
              {message.isNetworkError
                ? 'Backend API Not Connected'
                : message.isServiceUnavailable
                  ? 'AI Service Unavailable (503)'
                  : 'Unable to Answer Request'}
            </p>
            <p className="chat-error-body">{message.content}</p>
            {message.retryQuestion && onRetry && (
              <div className="chat-error-actions">
                <button
                  type="button"
                  className="chat-retry-button"
                  onClick={() => onRetry(message.retryQuestion)}
                  disabled={isLoading}
                >
                  Retry Question
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="chat-bubble is-assistant">
            {message.isDemo && message.demoNotice && (
              <p className="chat-demo-note">{message.demoNotice}</p>
            )}
            <div className="chat-bubble-text">{renderPlainTextParagraphs(message.content)}</div>

            {Array.isArray(message.citations) && message.citations.length > 0 && (
              <div className="chat-citations-block" aria-label="Source citations">
                <p className="chat-citations-heading">
                  {message.isDemo
                    ? `Sample Preview Citations (${message.citations.length})`
                    : `Sources Cited (${message.citations.length})`}
                </p>
                <ul className="chat-citations-list">
                  {message.citations.map((citation, index) => {
                    const citationKey = `${citation.documentId}-${citation.pageNumber ?? 'na'}-${index}`;
                    const isExpanded = expandedCitationKey === citationKey;

                    return (
                      <li key={citationKey} className="chat-citation-card">
                        <div className="chat-citation-top">
                          <span className="chat-citation-doc">
                            <FileTextIcon />
                            <span>{citation.documentName}</span>
                          </span>
                          <div className="chat-citation-badges">
                            <span
                              className={`chat-citation-type ${
                                citation.documentType === 'personal'
                                  ? 'is-personal'
                                  : 'is-official'
                              }`}
                            >
                              {citation.documentType === 'personal' ? 'Personal' : 'Official'}
                            </span>
                            <button
                              type="button"
                              className="chat-citation-toggle"
                              onClick={() =>
                                setExpandedCitationKey((prev) =>
                                  prev === citationKey ? null : citationKey
                                )
                              }
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? 'Hide Details' : 'Details'}
                            </button>
                          </div>
                        </div>
                        <p className="chat-citation-location">
                          {formatCitationLocation(citation)}
                        </p>
                        {citation.snippet && (
                          <p className="chat-citation-snippet">{citation.snippet}</p>
                        )}
                        {isExpanded && (
                          <dl className="chat-citation-details">
                            <div>
                              <dt>Document ID</dt>
                              <dd>{citation.documentId}</dd>
                            </div>
                            <div>
                              <dt>Source Type</dt>
                              <dd>{citation.documentType}</dd>
                            </div>
                            <div>
                              <dt>Page</dt>
                              <dd>
                                {typeof citation.pageNumber === 'number'
                                  ? citation.pageNumber
                                  : 'Not specified'}
                              </dd>
                            </div>
                            <div>
                              <dt>Section</dt>
                              <dd>{citation.sectionTitle || 'General'}</dd>
                            </div>
                          </dl>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
