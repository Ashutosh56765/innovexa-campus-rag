import { useEffect, useRef } from 'react';
import { MAX_QUESTION_LENGTH } from '../../utils/chatHelpers';
import {
  DOCUMENT_ACCEPT_ATTRIBUTE,
  formatFileSize,
  getFileTypeLabel,
  MAX_UPLOAD_SIZE_MB,
  sanitizeDisplayFilename,
} from '../../utils/documentValidation';
import { FileTextIcon, PaperclipIcon, SendIcon, XIcon } from '../common/Icons';

/**
 * Responsive message composer supporting a single PDF/DOCX/TXT attachment,
 * Enter-to-send, Shift+Enter newlines, validation feedback, and loading states.
 */
export default function ChatComposer({
  value,
  onChange,
  onSubmit,
  attachedFile,
  onSelectAttachment,
  onRemoveAttachment,
  isLoading,
  validationError,
}) {
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!value && textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [value]);

  const resizeTextarea = (element) => {
    if (!element) {
      return;
    }
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 148)}px`;
  };

  const handleInputChange = (event) => {
    onChange(event.target.value);
    resizeTextarea(event.target);
  };

  const handleAttachmentButtonClick = () => {
    if (!isLoading) {
      fileInputRef.current?.click();
    }
  };

  const handleFileChange = (event) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      onSelectAttachment?.(files);
    }
    event.target.value = '';
  };

  const triggerSubmit = async () => {
    await onSubmit(value);
  };

  const handleFormSubmit = async (event) => {
    event.preventDefault();
    await triggerSubmit();
  };

  const handleKeyDown = async (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      await triggerSubmit();
    }
  };

  const characterCount = value.length;
  const showCharCount = characterCount >= Math.floor(MAX_QUESTION_LENGTH * 0.75);
  const canSend = !isLoading && value.trim().length > 0;
  const attachedName = attachedFile ? sanitizeDisplayFilename(attachedFile.name) : '';
  const attachedType = attachedFile
    ? getFileTypeLabel(attachedName, attachedFile.type)
    : '';
  const attachedSize = attachedFile ? formatFileSize(attachedFile.size) : '';

  return (
    <form className="chat-composer-form" onSubmit={handleFormSubmit} noValidate>
      {validationError && (
        <p id="chat-composer-error" className="chat-composer-error" role="alert">
          {validationError}
        </p>
      )}

      {attachedFile && (
        <div className="chat-attachment-preview" aria-label="Selected document attachment">
          <div className="chat-attachment-chip">
            <span className="chat-attachment-chip-icon" aria-hidden="true">
              <FileTextIcon />
            </span>
            <span className="chat-attachment-chip-name" title={attachedName}>
              {attachedName}
            </span>
            <span className="chat-attachment-chip-meta">
              {attachedType} · {attachedSize}
            </span>
            <button
              type="button"
              className="chat-attachment-remove"
              onClick={onRemoveAttachment}
              disabled={isLoading}
              aria-label={`Remove attached file ${attachedName}`}
              title="Remove attachment"
            >
              <XIcon />
            </button>
          </div>
          <span className="chat-attachment-note">
            1 file attached (PDF, DOCX, TXT · max {MAX_UPLOAD_SIZE_MB} MB)
          </span>
        </div>
      )}

      <div className={`chat-composer-box ${validationError ? 'has-error' : ''}`}>
        <input
          ref={fileInputRef}
          type="file"
          className="chat-sr-only"
          accept={DOCUMENT_ACCEPT_ATTRIBUTE}
          onChange={handleFileChange}
          disabled={isLoading}
          aria-label="Select a PDF, DOCX, or TXT document to attach"
        />

        <button
          type="button"
          className={`chat-attach-button ${attachedFile ? 'has-attachment' : ''}`}
          onClick={handleAttachmentButtonClick}
          disabled={isLoading}
          aria-label={
            attachedFile
              ? `Replace attached document (${attachedName})`
              : 'Attach a PDF, DOCX, or TXT document'
          }
          title="Attach PDF, DOCX, or TXT (max 10 MB)"
        >
          <PaperclipIcon />
        </button>

        <label className="chat-sr-only" htmlFor="chat-question-input">
          Ask Campus AI Assistant
        </label>
        <textarea
          ref={textareaRef}
          id="chat-question-input"
          name="question"
          rows={1}
          className="chat-composer-input"
          placeholder="Ask about admissions, library timings, exam schedules, or your attached document..."
          value={value}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          disabled={isLoading}
          maxLength={MAX_QUESTION_LENGTH + 50}
          aria-invalid={Boolean(validationError)}
          aria-describedby={validationError ? 'chat-composer-error' : 'chat-composer-hint'}
        />

        <button
          type="submit"
          className="chat-send-button"
          disabled={!canSend}
          aria-busy={isLoading}
          aria-label={isLoading ? 'Sending question' : 'Send message'}
        >
          {isLoading ? (
            <>
              <span className="chat-send-spinner" aria-hidden="true" />
              <span>Sending</span>
            </>
          ) : (
            <>
              <span>Send</span>
              <SendIcon />
            </>
          )}
        </button>
      </div>

      <div className="chat-composer-footer">
        <p id="chat-composer-hint" className="chat-composer-hint">
          Press <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line ·
          Attach 1 PDF, DOCX, or TXT (max {MAX_UPLOAD_SIZE_MB} MB)
        </p>
        {showCharCount && (
          <span
            className={`chat-char-counter ${
              characterCount > MAX_QUESTION_LENGTH ? 'is-over' : ''
            }`}
          >
            {characterCount}/{MAX_QUESTION_LENGTH}
          </span>
        )}
      </div>
    </form>
  );
}
