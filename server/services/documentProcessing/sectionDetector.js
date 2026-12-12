'use strict';

const MAX_HEADING_LENGTH = 100;
const MIN_HEADING_LENGTH = 3;

const MARKDOWN_HEADING_REGEX = /^#{1,6}\s+(.+)$/;
const LABELED_SECTION_REGEX =
  /^(?:Section|Chapter|Unit|Module|Part|Appendix)\s+[A-Za-z0-9IVX]+(?:\.[A-Za-z0-9]+)*(?:\s*[:.-]\s*.+)?$/i;
const NUMBERED_HEADING_REGEX =
  /^\d+(?:\.\d+){0,3}\.?\s+([A-Z][A-Za-z0-9\s,&()'/:_-]{2,80})$/;
const ALL_CAPS_HEADING_REGEX = /^[A-Z][A-Z0-9\s,&()'/:_-]{2,79}$/;

/**
 * Strips trailing colon/whitespace from a detected heading without inventing words.
 * @param {string} rawHeading
 * @returns {string}
 */
function cleanHeadingTitle(rawHeading) {
  return rawHeading.replace(/\s+/g, ' ').replace(/:+$/, '').trim();
}

/**
 * Conservatively detects whether a single normalized line is a section heading.
 * Returns the heading title string, or null if the line does not clearly look like a heading.
 *
 * @param {string} line
 * @returns {string | null}
 */
function detectHeadingFromLine(line) {
  if (typeof line !== 'string') {
    return null;
  }

  const trimmed = line.trim();
  if (trimmed.length < MIN_HEADING_LENGTH || trimmed.length > MAX_HEADING_LENGTH) {
    return null;
  }

  // Reject lines that look like ordinary prose sentences ending in punctuation.
  if (/[.!?;,]$/.test(trimmed) && !/^\d+(?:\.\d+)*\.$/.test(trimmed)) {
    // Allow Markdown headings even if phrased as a question (e.g., "## What is covered?")
    if (!MARKDOWN_HEADING_REGEX.test(trimmed)) {
      return null;
    }
  }

  const mdMatch = trimmed.match(MARKDOWN_HEADING_REGEX);
  if (mdMatch) {
    const title = cleanHeadingTitle(mdMatch[1]);
    return title.length >= MIN_HEADING_LENGTH ? title : null;
  }

  if (LABELED_SECTION_REGEX.test(trimmed)) {
    const title = cleanHeadingTitle(trimmed);
    return title.length >= MIN_HEADING_LENGTH ? title : null;
  }

  const numberedMatch = trimmed.match(NUMBERED_HEADING_REGEX);
  if (numberedMatch) {
    const candidateBody = numberedMatch[1].trim();
    const words = candidateBody.split(/\s+/);
    // Avoid misclassifying long numbered bullet items/sentences as headings.
    if (words.length <= 10 && /[A-Za-z]{2,}/.test(candidateBody)) {
      return cleanHeadingTitle(trimmed);
    }
  }

  if (ALL_CAPS_HEADING_REGEX.test(trimmed)) {
    const lettersOnly = trimmed.replace(/[^A-Z]/g, '');
    const words = trimmed.split(/\s+/);
    // Require meaningful alphabetic text and avoid table rows with many numbers.
    const digitCount = trimmed.replace(/[^0-9]/g, '').length;
    if (lettersOnly.length >= 4 && digitCount <= 4 && words.length <= 10) {
      return cleanHeadingTitle(trimmed);
    }
  }

  return null;
}

/**
 * Segments normalized plain text (PDF page or TXT document) into section-tagged blocks.
 * Text appearing before the first detected heading receives section = null.
 *
 * @param {string} normalizedText
 * @param {string | null} [initialSection=null]
 * @returns {{ segments: Array<{ text: string, section: string | null }>, lastSection: string | null }}
 */
function segmentTextBySection(normalizedText, initialSection = null) {
  if (typeof normalizedText !== 'string' || !normalizedText.trim()) {
    return { segments: [], lastSection: initialSection };
  }

  const lines = normalizedText.split('\n');
  const blocks = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      blocks.push({ type: 'break', text: '' });
      continue;
    }

    const heading = detectHeadingFromLine(trimmed);
    if (heading) {
      blocks.push({ type: 'heading', text: trimmed, title: heading });
    } else {
      blocks.push({ type: 'paragraph', text: trimmed });
    }
  }

  return groupBlocksBySection(blocks, initialSection);
}

/**
 * Segments structured blocks (such as DOCX headings + paragraphs) into section-tagged segments.
 *
 * @param {Array<{ type: 'heading'|'paragraph'|'break', text: string, title?: string }>} blocks
 * @param {string | null} [initialSection=null]
 * @returns {{ segments: Array<{ text: string, section: string | null }>, lastSection: string | null }}
 */
function groupBlocksBySection(blocks, initialSection = null) {
  let currentSection = initialSection;
  const segments = [];
  let bufferLines = [];

  const flushBuffer = () => {
    const joined = bufferLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (joined) {
      segments.push({
        text: joined,
        section: currentSection
      });
    }
    bufferLines = [];
  };

  for (const block of blocks) {
    if (!block) {
      continue;
    }

    if (block.type === 'break') {
      if (bufferLines.length > 0 && bufferLines[bufferLines.length - 1] !== '') {
        bufferLines.push('');
      }
      continue;
    }

    if (block.type === 'heading') {
      const headingTitle = cleanHeadingTitle(block.title || block.text || '');
      if (!headingTitle) {
        continue;
      }
      flushBuffer();
      currentSection = headingTitle;
      // Keep the heading line in the section text so downstream chunks preserve context.
      bufferLines.push(block.text.trim());
      continue;
    }

    const lineText = typeof block.text === 'string' ? block.text.trim() : '';
    if (!lineText) {
      continue;
    }

    // For paragraphs from DOCX without explicit Heading styles, allow conservative line check
    if (block.allowHeuristicHeading) {
      const heuristicTitle = detectHeadingFromLine(lineText);
      if (heuristicTitle) {
        flushBuffer();
        currentSection = heuristicTitle;
        bufferLines.push(lineText);
        continue;
      }
    }

    bufferLines.push(lineText);
  }

  flushBuffer();

  return {
    segments,
    lastSection: currentSection
  };
}

module.exports = {
  detectHeadingFromLine,
  segmentTextBySection,
  groupBlocksBySection
};
