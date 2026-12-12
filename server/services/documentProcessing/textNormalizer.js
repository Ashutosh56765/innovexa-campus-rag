'use strict';

// Control characters excluding \n (0x0A) and \t (0x09)
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ZERO_WIDTH_CHARS_REGEX = /[\uFEFF\u200B-\u200D\u2060]/g;

/**
 * Normalizes raw extracted text while preserving paragraph boundaries,
 * headings, and original factual meaning.
 *
 * @param {string} rawText
 * @returns {string}
 */
function normalizeText(rawText) {
  if (typeof rawText !== 'string' || !rawText) {
    return '';
  }

  let text = rawText
    .replace(/\r\n?/g, '\n')
    .replace(ZERO_WIDTH_CHARS_REGEX, '')
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(/\t+/g, ' ');

  // Rejoin soft-wrapped hyphenated words (e.g., "atten-\ndance" -> "attendance")
  // only when the continuation starts with lowercase letters.
  text = text.replace(/([A-Za-z]{2,})-\n([a-z]{2,})/g, '$1$2');

  const cleanedLines = text
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim());

  // Collapse runs of 2+ blank lines down to a single empty line (paragraph break).
  const normalizedLines = [];
  let consecutiveEmpty = 0;

  for (const line of cleanedLines) {
    if (line === '') {
      consecutiveEmpty += 1;
      if (consecutiveEmpty <= 1) {
        normalizedLines.push('');
      }
    } else {
      consecutiveEmpty = 0;
      normalizedLines.push(line);
    }
  }

  return normalizedLines.join('\n').trim();
}

module.exports = {
  normalizeText
};
