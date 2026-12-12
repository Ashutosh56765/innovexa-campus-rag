import { useEffect, useRef } from 'react';
import { SparklesIcon } from '../common/Icons';
import ChatMessageItem from './ChatMessageItem';
import SuggestedQuestions from './SuggestedQuestions';

/**
 * Scrollable conversation thread with centered SaaS welcome screen when empty,
 * alternating user/assistant bubbles, and loading state.
 */
export default function ChatMessageList({
  messages,
  isLoading,
  onSelectQuestion,
  onRetry,
}) {
  const bottomAnchorRef = useRef(null);

  useEffect(() => {
    bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isLoading]);

  return (
    <div
      className="chat-thread"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label="Campus helpdesk conversation"
    >
      <div className="chat-thread-inner">
        {messages.length === 0 && !isLoading ? (
          <div className="chat-welcome-center">
            <div className="chat-welcome-emblem" aria-hidden="true">
              <SparklesIcon />
            </div>
            <h3 className="chat-welcome-title">How can I help you today?</h3>
            <p className="chat-welcome-subtitle">
              Ask a question about campus policies, schedules, or your own uploaded PDF, DOCX,
              and TXT documents. Answers require verified backend sources.
            </p>
            <SuggestedQuestions onSelectQuestion={onSelectQuestion} disabled={isLoading} />
          </div>
        ) : (
          messages.map((message) => (
            <ChatMessageItem
              key={message.id}
              message={message}
              onRetry={onRetry}
              isLoading={isLoading}
            />
          ))
        )}

        {isLoading && (
          <div
            className="chat-message-row is-assistant"
            role="status"
            aria-label="Campus AI Assistant is generating a response"
          >
            <div className="chat-assistant-avatar" aria-hidden="true">
              <SparklesIcon />
            </div>
            <div className="chat-message-stack is-assistant">
              <div className="chat-assistant-meta">
                <span className="chat-assistant-name">Campus AI Assistant</span>
              </div>
              <div className="chat-bubble is-assistant is-loading">
                <span className="chat-typing-dots" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="chat-loading-label">
                  Searching campus documents and generating answer...
                </span>
              </div>
            </div>
          </div>
        )}

        <div ref={bottomAnchorRef} className="chat-scroll-anchor" aria-hidden="true" />
      </div>
    </div>
  );
}
