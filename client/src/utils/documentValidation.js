export const MAX_UPLOAD_SIZE_MB = 10;
export const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;

export const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.docx', '.txt'];

const EXTENSION_MIME_MAP = {
  '.pdf': new Set(['application/pdf']),
  '.docx': new Set([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]),
  '.txt': new Set(['text/plain']),
};

export const DOCUMENT_ACCEPT_ATTRIBUTE =
  '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain';

export const DOCUMENT_CATEGORIES = [
  { value: 'other', label: 'Other / Study Material' },
  { value: 'handbook', label: 'Handbook' },
  { value: 'exam_schedule', label: 'Exam Schedule' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'circular', label: 'Circular' },
];

/**
 * Strips path segments and unsafe control characters for safe React display.
 * @param {string} rawName
 * @returns {string}
 */
export function sanitizeDisplayFilename(rawName) {
  if (typeof rawName !== 'string') {
    return 'untitled-document';
  }

  const baseName = rawName.split(/[/\\]/).pop() || '';
  const cleaned = Array.from(baseName)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return 'untitled-document';
  }

  return cleaned.slice(0, 180);
}

/**
 * Extracts a lowercase file extension (including leading dot) from a filename.
 * @param {string} filename
 * @returns {string}
 */
export function getFileExtension(filename) {
  const safeName = sanitizeDisplayFilename(filename);
  const lastDotIndex = safeName.lastIndexOf('.');
  if (lastDotIndex <= 0) {
    return '';
  }
  return safeName.slice(lastDotIndex).toLowerCase();
}

/**
 * Formats a byte count into a human-readable file size label.
 * @param {number} bytes
 * @returns {string}
 */
export function formatFileSize(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) {
    return 'Unknown size';
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }

  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
}

/**
 * Returns a short readable file type label (PDF, DOCX, TXT) from filename or MIME type.
 * @param {string} filename
 * @param {string} [mimeType]
 * @returns {string}
 */
export function getFileTypeLabel(filename, mimeType = '') {
  const ext = getFileExtension(filename);
  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return 'PDF';
  }
  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'DOCX';
  }
  if (ext === '.txt' || mimeType === 'text/plain') {
    return 'TXT';
  }
  return 'Document';
}

/**
 * Maps a category key to a readable label.
 * @param {string} category
 * @returns {string}
 */
export function getCategoryLabel(category) {
  const match = DOCUMENT_CATEGORIES.find((item) => item.value === category);
  return match ? match.label : 'Other';
}

/**
 * Validates a single File against Skill.md / api-documentation.md upload rules
 * (PDF, DOCX, TXT only, non-empty, <= MAX_UPLOAD_SIZE_MB).
 * @param {File} file
 * @param {{ maxSizeBytes?: number }} [options]
 * @returns {{
 *   isValid: boolean,
 *   error: string,
 *   sanitizedName: string,
 *   extension: string,
 *   fileTypeLabel: string
 * }}
 */
export function validateDocumentFile(file, options = {}) {
  const maxSizeBytes = options.maxSizeBytes ?? MAX_UPLOAD_SIZE_BYTES;
  const maxSizeMb = Math.round((maxSizeBytes / (1024 * 1024)) * 10) / 10;

  if (!file || typeof file.name !== 'string' || typeof file.size !== 'number') {
    return {
      isValid: false,
      error: 'Please select a valid PDF, DOCX, or TXT file.',
      sanitizedName: '',
      extension: '',
      fileTypeLabel: 'Document',
    };
  }

  const sanitizedName = sanitizeDisplayFilename(file.name);
  const extension = getFileExtension(sanitizedName);
  const fileTypeLabel = getFileTypeLabel(sanitizedName, file.type);

  if (!ALLOWED_DOCUMENT_EXTENSIONS.includes(extension)) {
    return {
      isValid: false,
      error: `"${sanitizedName}" is not a supported format. Only PDF, DOCX, and TXT files are allowed.`,
      sanitizedName,
      extension,
      fileTypeLabel,
    };
  }

  const normalizedMime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  const allowedMimesForExt = EXTENSION_MIME_MAP[extension];
  if (normalizedMime && allowedMimesForExt && !allowedMimesForExt.has(normalizedMime)) {
    return {
      isValid: false,
      error: `"${sanitizedName}" has an unsupported file MIME type (${normalizedMime}). Only valid PDF, DOCX, and TXT files are allowed.`,
      sanitizedName,
      extension,
      fileTypeLabel,
    };
  }

  if (file.size <= 0) {
    return {
      isValid: false,
      error: `"${sanitizedName}" is empty (0 bytes). Please choose a non-empty document.`,
      sanitizedName,
      extension,
      fileTypeLabel,
    };
  }

  if (file.size > maxSizeBytes) {
    return {
      isValid: false,
      error: `"${sanitizedName}" (${formatFileSize(file.size)}) exceeds the ${maxSizeMb} MB upload limit.`,
      sanitizedName,
      extension,
      fileTypeLabel,
    };
  }

  return {
    isValid: true,
    error: '',
    sanitizedName,
    extension,
    fileTypeLabel,
  };
}

/**
 * Validates a list of selected/dropped files, returning accepted File objects and error messages.
 * @param {FileList | File[]} fileList
 * @returns {{ validFiles: File[], errors: string[] }}
 */
export function validateDocumentBatch(fileList) {
  const files = Array.from(fileList || []);
  const validFiles = [];
  const errors = [];

  for (const file of files) {
    const result = validateDocumentFile(file);
    if (result.isValid) {
      validFiles.push(file);
    } else if (result.error) {
      errors.push(result.error);
    }
  }

  return { validFiles, errors };
}
