export const MAX_QUESTION_LENGTH = 1000;

export const SUGGESTED_QUESTIONS = [
  'How do I apply for a scholarship?',
  'Explain the attendance policy.',
  'Find information about examination rules.',
  'Search my uploaded documents.',
];

export const DOCUMENT_SCOPE_OPTIONS = [
  { value: 'all', label: 'All Sources' },
  { value: 'official', label: 'Official Campus' },
  { value: 'personal', label: 'Personal Uploads' },
];

export const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Categories' },
  { value: 'handbook', label: 'Handbook' },
  { value: 'exam_schedule', label: 'Exam Schedule' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'circular', label: 'Circular' },
  { value: 'other', label: 'Other' },
];

/**
 * Validates and normalizes a chat question before sending it to the API.
 * @param {string} rawQuestion
 * @returns {{ isValid: boolean, cleaned: string, error: string }}
 */
export function validateChatQuestion(rawQuestion) {
  const cleaned = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';

  if (!cleaned) {
    return {
      isValid: false,
      cleaned: '',
      error: 'Please enter a campus question before sending.',
    };
  }

  if (cleaned.length > MAX_QUESTION_LENGTH) {
    return {
      isValid: false,
      cleaned,
      error: `Question must be ${MAX_QUESTION_LENGTH} characters or fewer.`,
    };
  }

  return {
    isValid: true,
    cleaned,
    error: '',
  };
}

/**
 * Creates a unique client-side message identifier.
 * @param {string} prefix
 * @returns {string}
 */
export function createMessageId(prefix = 'msg') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Formats an ISO timestamp or Date into a concise local time string.
 * @param {string | number | Date} value
 * @returns {string}
 */
export function formatMessageTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Formats verified citation location metadata into a readable label.
 * @param {{ pageNumber?: number | null, sectionTitle?: string }} citation
 * @returns {string}
 */
export function formatCitationLocation(citation) {
  const parts = [];
  if (typeof citation?.pageNumber === 'number' && citation.pageNumber > 0) {
    parts.push(`Page ${citation.pageNumber}`);
  }
  const section = typeof citation?.sectionTitle === 'string' ? citation.sectionTitle.trim() : '';
  if (section) {
    parts.push(section);
  }
  return parts.length > 0 ? parts.join(' · ') : 'General';
}
