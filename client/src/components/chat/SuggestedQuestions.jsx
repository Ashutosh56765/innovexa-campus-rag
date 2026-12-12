import { SUGGESTED_QUESTIONS } from '../../utils/chatHelpers';
import { ArrowRightIcon } from '../common/Icons';

/**
 * Example starter prompts shown in the centered empty chat state.
 */
export default function SuggestedQuestions({ onSelectQuestion, disabled }) {
  return (
    <section className="chat-suggestions" aria-label="Example prompts">
      <p className="chat-suggestions-label">Example prompts</p>
      <div className="chat-suggestions-grid">
        {SUGGESTED_QUESTIONS.map((question) => (
          <button
            key={question}
            type="button"
            className="chat-suggestion-chip"
            onClick={() => onSelectQuestion(question)}
            disabled={disabled}
          >
            <span className="chat-suggestion-text">{question}</span>
            <span className="chat-suggestion-icon" aria-hidden="true">
              <ArrowRightIcon />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
