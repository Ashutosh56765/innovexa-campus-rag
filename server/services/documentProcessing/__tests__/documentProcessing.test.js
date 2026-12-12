'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  processDocument,
  extractDocument,
  configureTokenizer,
  resetTokenizer,
  CHUNK_CONFIG,
  ERROR_CODES,
  DocumentProcessingError
} = require('../index');
const { normalizeText } = require('../textNormalizer');
const { detectHeadingFromLine, segmentTextBySection } = require('../sectionDetector');
const { chunkSegments } = require('../chunker');
const { extractPdf } = require('../extractors/pdfExtractor');
const { extractDocx, parseMammothHtmlToBlocks } = require('../extractors/docxExtractor');
const { inspectDocxZipMetadata } = require('../extractors/zipInspector');
const { cleanupTempFile, verifyOwnedTempFile } = require('../tempFileCleanup');

/**
 * Builds a minimal real ZIP archive buffer (EOCD + Central Directory + Local Header)
 * with configurable declared sizes in the Central Directory for testing ZIP-bomb guards.
 */
function buildTestZipBuffer(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const payload = Buffer.from(entry.data || '', 'utf8');
    const compressedSize = entry.declaredCompressedSize ?? payload.length;
    const uncompressedSize = entry.declaredUncompressedSize ?? payload.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(compressedSize >>> 0, 18);
    localHeader.writeUInt32LE(uncompressedSize >>> 0, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, payload);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt32LE(compressedSize >>> 0, 20);
    cdHeader.writeUInt32LE(uncompressedSize >>> 0, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset >>> 0, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TXT_MIME = 'text/plain';

// Deterministic word-based tokenizer for testing token boundaries and overlap math
// without making network calls or claiming Google SentencePiece parity.
function deterministicTestTokenizer(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildWords(prefix, count) {
  const words = [];
  for (let i = 1; i <= count; i += 1) {
    words.push(`${prefix}${i}`);
  }
  return words.join(' ');
}

describe('documentProcessing module', () => {
  let tempRoot;
  let stagingDir;
  let persistentDir;

  beforeEach(async () => {
    resetTokenizer();
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'innovexa-docproc-'));
    stagingDir = path.join(tempRoot, 'uploads');
    persistentDir = path.join(tempRoot, 'persistent');
    await fs.mkdir(stagingDir, { recursive: true });
    await fs.mkdir(persistentDir, { recursive: true });
  });

  afterEach(async () => {
    resetTokenizer();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  describe('textNormalizer', () => {
    it('normalizes CRLF, tabs, control chars, zero-width chars, and hyphenated wraps', () => {
      const input = '\uFEFF  Hello\u200B\t\tworld\r\n\r\n\r\natten-\ndance\x00 policy  \r\n';
      const result = normalizeText(input);
      assert.equal(result, 'Hello world\n\nattendance policy');
    });
  });

  describe('sectionDetector', () => {
    it('assigns null before the first heading and detects clear headings conservatively', () => {
      const text = [
        'Introductory campus notice without a heading.',
        '',
        '1.1 Attendance Policy',
        'Students must maintain 75% attendance.',
        '',
        'EXAMINATION RULES',
        'Carry your student ID card.'
      ].join('\n');

      const { segments } = segmentTextBySection(text, null);
      assert.equal(segments.length, 3);
      assert.equal(segments[0].section, null);
      assert.match(segments[0].text, /Introductory campus notice/);
      assert.equal(segments[1].section, '1.1 Attendance Policy');
      assert.equal(segments[2].section, 'EXAMINATION RULES');
    });

    it('does not invent section names from ordinary sentences', () => {
      assert.equal(detectHeadingFromLine('This is a regular sentence ending with a period.'), null);
      assert.equal(detectHeadingFromLine('hi'), null);
    });
  });

  describe('TXT processing and null page metadata', () => {
    it('extracts UTF-8 text with BOM, returns null pageCount/pageNumber, and cleans up staged file', async () => {
      const stagedTxt = path.join(stagingDir, 'circular.txt');
      const content = '\uFEFFNotice before headings.\n\n## Library Hours\nOpen Monday to Saturday.';
      await fs.writeFile(stagedTxt, content, 'utf8');

      configureTokenizer(deterministicTestTokenizer);

      const result = await processDocument(
        { filePath: stagedTxt, mimeType: 'text/plain; charset=utf-8' },
        { uploadDir: stagingDir }
      );

      assert.equal(result.pageCount, null);
      assert.equal(result.chunkCount, result.chunks.length);
      assert.equal(result.chunkCount, 2);
      assert.deepEqual(result.chunks[0], {
        text: 'Notice before headings.',
        chunkIndex: 0,
        pageNumber: null,
        section: null
      });
      assert.deepEqual(result.chunks[1], {
        text: '## Library Hours\nOpen Monday to Saturday.',
        chunkIndex: 1,
        pageNumber: null,
        section: 'Library Hours'
      });

      await assert.rejects(() => fs.access(stagedTxt), { code: 'ENOENT' });
    });

    it('rejects empty/whitespace TXT and binary NUL-byte TXT while still cleaning up staged file', async () => {
      const emptyTxt = path.join(stagingDir, 'empty.txt');
      await fs.writeFile(emptyTxt, '   \n\n  ', 'utf8');

      await assert.rejects(
        () => processDocument({ filePath: emptyTxt, mimeType: TXT_MIME }, { uploadDir: stagingDir }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.EMPTY_DOCUMENT_TEXT
      );
      await assert.rejects(() => fs.access(emptyTxt), { code: 'ENOENT' });

      const binaryTxt = path.join(stagingDir, 'binary.txt');
      await fs.writeFile(binaryTxt, Buffer.from([0x48, 0x69, 0x00, 0x21]));

      await assert.rejects(
        () => processDocument({ filePath: binaryTxt, mimeType: TXT_MIME }, { uploadDir: stagingDir }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );
      await assert.rejects(() => fs.access(binaryTxt), { code: 'ENOENT' });
    });

    it('rejects invalid UTF-8 byte sequences in TXT files', async () => {
      const badUtf8 = path.join(stagingDir, 'bad-utf8.txt');
      await fs.writeFile(badUtf8, Buffer.from([0xff, 0xfe, 0xfd, 0x61]));

      await assert.rejects(
        () => processDocument({ filePath: badUtf8, mimeType: TXT_MIME }, { uploadDir: stagingDir }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );
      await assert.rejects(() => fs.access(badUtf8), { code: 'ENOENT' });
    });
  });

  describe('PDF extraction, page boundaries, and error safety', () => {
    it('preserves actual pageCount, 1-based pageNumber, and never overlaps chunks across PDF pages', async () => {
      const stagedPdf = path.join(stagingDir, 'handbook.pdf');
      await fs.writeFile(stagedPdf, '%PDF-1.4\n%fake-pdf-header');

      const page1Body = buildWords('p1w', 950);
      const page2Body = buildWords('p2w', 950);

      const mockPdfjsLoader = async () => ({
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 2,
            getPage: async (pageNum) => ({
              getTextContent: async () => ({
                items:
                  pageNum === 1
                    ? [
                        { str: '1.1 Attendance Policy', hasEOL: true, transform: [1, 0, 0, 1, 0, 700] },
                        { str: page1Body, hasEOL: true, transform: [1, 0, 0, 1, 0, 680] }
                      ]
                    : [
                        { str: page2Body, hasEOL: true, transform: [1, 0, 0, 1, 0, 700] }
                      ]
              }),
              cleanup: () => {}
            }),
            destroy: async () => {}
          }),
          destroy: async () => {}
        })
      });

      const result = await processDocument(
        { filePath: stagedPdf, mimeType: PDF_MIME },
        {
          uploadDir: stagingDir,
          countTokens: deterministicTestTokenizer,
          pdfOptions: { pdfjsLoader: mockPdfjsLoader }
        }
      );

      assert.equal(result.pageCount, 2);
      assert.equal(result.chunkCount, result.chunks.length);
      assert.ok(result.chunks.length >= 4);

      const page1Chunks = result.chunks.filter((c) => c.pageNumber === 1);
      const page2Chunks = result.chunks.filter((c) => c.pageNumber === 2);
      assert.ok(page1Chunks.length >= 2);
      assert.ok(page2Chunks.length >= 2);

      // Verify strict page-boundary isolation and section carryover across pages
      for (const c of page1Chunks) {
        assert.equal(c.section, '1.1 Attendance Policy');
        assert.ok(!c.text.includes('p2w1'));
        assert.ok(deterministicTestTokenizer(c.text) <= CHUNK_CONFIG.targetTokens);
      }
      for (const c of page2Chunks) {
        assert.equal(c.section, '1.1 Attendance Policy');
        assert.ok(!c.text.includes('p1w'));
        assert.ok(deterministicTestTokenizer(c.text) <= CHUNK_CONFIG.targetTokens);
      }

      // Verify sequential zero-based chunkIndex
      result.chunks.forEach((chunk, idx) => {
        assert.equal(chunk.chunkIndex, idx);
      });

      await assert.rejects(() => fs.access(stagedPdf), { code: 'ENOENT' });
    });

    it('rejects scanned/image-only PDFs with EMPTY_DOCUMENT_TEXT and cleans up temp file', async () => {
      const scannedPdf = path.join(stagingDir, 'scanned.pdf');
      await fs.writeFile(scannedPdf, '%PDF-1.4\n%image-only');

      const emptyPdfLoader = async () => ({
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 2,
            getPage: async () => ({
              getTextContent: async () => ({ items: [{ str: '   ', hasEOL: true }] }),
              cleanup: () => {}
            }),
            destroy: async () => {}
          }),
          destroy: async () => {}
        })
      });

      await assert.rejects(
        () =>
          processDocument(
            { filePath: scannedPdf, mimeType: PDF_MIME },
            {
              uploadDir: stagingDir,
              countTokens: deterministicTestTokenizer,
              pdfOptions: { pdfjsLoader: emptyPdfLoader }
            }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.EMPTY_DOCUMENT_TEXT
      );
      await assert.rejects(() => fs.access(scannedPdf), { code: 'ENOENT' });
    });

    it('handles corrupted and encrypted PDFs safely without leaking document content or host paths', async () => {
      const secretMarker = 'CONFIDENTIAL_STUDENT_DATA_DO_NOT_LEAK';
      const encryptedPdf = path.join(stagingDir, 'encrypted.pdf');
      await fs.writeFile(encryptedPdf, `%PDF-1.4\n${secretMarker}`);

      const passwordErrorLoader = async () => ({
        getDocument: () => ({
          promise: Promise.reject(Object.assign(new Error(secretMarker), { name: 'PasswordException' })),
          destroy: async () => {}
        })
      });

      await assert.rejects(
        () => extractPdf(encryptedPdf, { pdfjsLoader: passwordErrorLoader }),
        (err) => {
          assert.equal(err.code, ERROR_CODES.EXTRACTION_FAILED);
          assert.ok(!err.message.includes(secretMarker));
          assert.ok(!err.message.includes(stagingDir));
          return true;
        }
      );
    });
  });

  describe('DOCX extraction and heading preservation', () => {
    it('extracts DOCX headings, sets null pageCount/pageNumber, and strips scripts safely', async () => {
      const stagedDocx = path.join(stagingDir, 'syllabus.docx');
      await fs.writeFile(
        stagedDocx,
        buildTestZipBuffer([{ name: 'word/document.xml', data: '<w:document/>' }])
      );

      const mockMammothLoader = async () => ({
        convertToHtml: async () => ({
          value: [
            '<p>Document preamble before any heading.</p>',
            '<h1>Course Syllabus</h1>',
            '<script>alert("xss")</script>',
            '<p>CS101 covers algorithms &amp; data structures.</p>',
            '<h2>Grading Policy</h2>',
            '<p>Final exam is 60%.</p>'
          ].join('')
        })
      });

      const result = await processDocument(
        { filePath: stagedDocx, mimeType: DOCX_MIME },
        {
          uploadDir: stagingDir,
          countTokens: deterministicTestTokenizer,
          docxOptions: { mammothLoader: mockMammothLoader }
        }
      );

      assert.equal(result.pageCount, null);
      assert.equal(result.chunkCount, 3);
      assert.deepEqual(result.chunks[0], {
        text: 'Document preamble before any heading.',
        chunkIndex: 0,
        pageNumber: null,
        section: null
      });
      assert.equal(result.chunks[1].section, 'Course Syllabus');
      assert.equal(result.chunks[1].pageNumber, null);
      assert.ok(result.chunks[1].text.includes('algorithms & data structures.'));
      assert.ok(!result.chunks[1].text.includes('alert'));
      assert.equal(result.chunks[2].section, 'Grading Policy');
      assert.equal(result.chunks[2].pageNumber, null);

      await assert.rejects(() => fs.access(stagedDocx), { code: 'ENOENT' });
    });

    it('preserves paragraph and table-cell boundaries in mammoth HTML without concatenation', () => {
      const html = [
        '<p>First paragraph.</p>',
        '<p>Second paragraph.</p>',
        '<ul><li><p>Item one.</p><p>Item two.</p></li></ul>',
        '<table><tr><td><p>Cell A</p><p>Cell B</p></td><td>Score</td></tr></table>'
      ].join('');

      const blocks = parseMammothHtmlToBlocks(html);
      const textOnly = blocks
        .filter((b) => b.type === 'paragraph')
        .map((b) => b.text)
        .join('\n');

      assert.ok(textOnly.includes('First paragraph.'));
      assert.ok(textOnly.includes('Second paragraph.'));
      assert.ok(textOnly.includes('Item one.'));
      assert.ok(textOnly.includes('Item two.'));
      assert.ok(textOnly.includes('Cell A'));
      assert.ok(textOnly.includes('Cell B'));
      assert.ok(!textOnly.includes('paragraph.Second'));
      assert.ok(!textOnly.includes('one.Item'));
      assert.ok(!textOnly.includes('ACell'));
      assert.ok(!textOnly.includes('BScore'));
    });

    it('blocks DOCX ZIP bombs before invoking mammoth', async () => {
      const zipBombDocx = path.join(stagingDir, 'zipbomb.docx');
      await fs.writeFile(
        zipBombDocx,
        buildTestZipBuffer([
          {
            name: 'word/document.xml',
            data: 'tiny',
            declaredCompressedSize: 100,
            declaredUncompressedSize: 50 * 1024 * 1024
          }
        ])
      );

      let mammothCalled = false;
      const spyMammoth = async () => {
        mammothCalled = true;
        return { convertToHtml: async () => ({ value: '<p>should not run</p>' }) };
      };

      await assert.rejects(
        () =>
          processDocument(
            { filePath: zipBombDocx, mimeType: DOCX_MIME },
            {
              uploadDir: stagingDir,
              countTokens: deterministicTestTokenizer,
              docxOptions: { mammothLoader: spyMammoth }
            }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.DOCUMENT_TOO_LARGE
      );

      assert.equal(mammothCalled, false);
      await assert.rejects(() => fs.access(zipBombDocx), { code: 'ENOENT' });
    });

    it('rejects DOCX ZIP archives exceeding entry limit, compression ratio, or Zip-Slip entry names', async () => {
      const zipSlipDocx = path.join(stagingDir, 'zipslip.docx');
      await fs.writeFile(
        zipSlipDocx,
        buildTestZipBuffer([
          { name: 'word/document.xml', data: 'ok' },
          { name: '../../evil.txt', data: 'bad' }
        ])
      );

      await assert.rejects(
        () => inspectDocxZipMetadata(zipSlipDocx),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.EXTRACTION_FAILED
      );

      const nonDocxZip = path.join(stagingDir, 'not-a-docx.docx');
      await fs.writeFile(nonDocxZip, buildTestZipBuffer([{ name: 'readme.txt', data: 'hello' }]));

      await assert.rejects(
        () => inspectDocxZipMetadata(nonDocxZip),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );

      const tooManyEntriesDocx = path.join(stagingDir, 'many-entries.docx');
      const entries = [{ name: 'word/document.xml', data: 'x' }];
      for (let i = 0; i < 15; i += 1) {
        entries.push({ name: `word/media/img${i}.png`, data: 'x' });
      }
      await fs.writeFile(tooManyEntriesDocx, buildTestZipBuffer(entries));

      await assert.rejects(
        () => inspectDocxZipMetadata(tooManyEntriesDocx, { maxEntries: 5 }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.DOCUMENT_TOO_LARGE
      );
    });

    it('handles corrupted DOCX files safely', async () => {
      const badDocx = path.join(stagingDir, 'corrupt.docx');
      await fs.writeFile(badDocx, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]));

      const failingMammoth = async () => ({
        convertToHtml: async () => {
          throw new Error('Corrupted zip central directory');
        }
      });

      await assert.rejects(
        () => extractDocx(badDocx, { mammothLoader: failingMammoth }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.EXTRACTION_FAILED
      );
    });
  });

  describe('chunker overlap and token boundaries', () => {
    it('produces 800-token max chunks with ~120-token overlap, zero-based indexes, and avoids redundant tokenizer calls', async () => {
      const longText = buildWords('tok', 1750);
      let callCount = 0;
      const countingTokenizer = (text) => {
        callCount += 1;
        return deterministicTestTokenizer(text);
      };

      const { chunkCount, chunks } = await chunkSegments(
        [{ text: longText, pageNumber: null, section: 'General Rules' }],
        {
          countTokens: countingTokenizer,
          targetTokens: 800,
          overlapTokens: 120
        }
      );

      assert.equal(chunkCount, chunks.length);
      assert.equal(chunkCount, 3);
      // Should be well under ~100 calls instead of calling per-word (1750+ calls)
      assert.ok(callCount < 100, `Expected <100 tokenizer calls, got ${callCount}`);

      for (let i = 0; i < chunks.length; i += 1) {
        assert.equal(chunks[i].chunkIndex, i);
        assert.equal(chunks[i].section, 'General Rules');
        assert.equal(chunks[i].pageNumber, null);
        assert.ok(deterministicTestTokenizer(chunks[i].text) <= 800);
      }

      // Check exact 120-token overlap between chunk 0 and chunk 1
      const c0Words = chunks[0].text.split(/\s+/);
      const c1Words = chunks[1].text.split(/\s+/);
      assert.deepEqual(c0Words.slice(-120), c1Words.slice(0, 120));
    });
  });

  describe('file size, PDF page limits, disguised TXT, and Windows path casing', () => {
    it('enforces maxFileBytes before any extractor reads the file and cleans up temp file', async () => {
      const oversizedTxt = path.join(stagingDir, 'oversized.txt');
      await fs.writeFile(oversizedTxt, 'A'.repeat(2048), 'utf8');

      let extractorCalled = false;
      await assert.rejects(
        () =>
          processDocument(
            { filePath: oversizedTxt, mimeType: TXT_MIME },
            {
              uploadDir: stagingDir,
              maxFileBytes: 1024,
              countTokens: deterministicTestTokenizer,
              extractors: {
                txt: async () => {
                  extractorCalled = true;
                  return { pageCount: null, segments: [] };
                }
              }
            }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.DOCUMENT_TOO_LARGE
      );

      assert.equal(extractorCalled, false);
      await assert.rejects(() => fs.access(oversizedTxt), { code: 'ENOENT' });
    });

    it('rejects PDFs exceeding configured maxPages before page iteration', async () => {
      const bigPdf = path.join(stagingDir, 'many-pages.pdf');
      await fs.writeFile(bigPdf, '%PDF-1.4\n%pages');

      let getPageCalled = false;
      const manyPageLoader = async () => ({
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 501,
            getPage: async () => {
              getPageCalled = true;
              return { getTextContent: async () => ({ items: [] }), cleanup: () => {} };
            },
            destroy: async () => {}
          }),
          destroy: async () => {}
        })
      });

      await assert.rejects(
        () =>
          processDocument(
            { filePath: bigPdf, mimeType: PDF_MIME },
            {
              uploadDir: stagingDir,
              countTokens: deterministicTestTokenizer,
              pdfOptions: { pdfjsLoader: manyPageLoader, maxPages: 500 }
            }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.DOCUMENT_TOO_LARGE
      );

      assert.equal(getPageCalled, false);
      await assert.rejects(() => fs.access(bigPdf), { code: 'ENOENT' });
    });

    it('rejects disguised PDFs uploaded as text/plain even with leading whitespace or UTF-8 BOM', async () => {
      const whitespacePdfAsTxt = path.join(stagingDir, 'ws-pdf.txt');
      await fs.writeFile(whitespacePdfAsTxt, '   \r\n\t%PDF-1.7\nfake', 'utf8');

      await assert.rejects(
        () =>
          processDocument(
            { filePath: whitespacePdfAsTxt, mimeType: TXT_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );
      await assert.rejects(() => fs.access(whitespacePdfAsTxt), { code: 'ENOENT' });

      const bomPdfAsTxt = path.join(stagingDir, 'bom-pdf.txt');
      await fs.writeFile(
        bomPdfAsTxt,
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('  %PDF-1.4\nfake', 'utf8')])
      );

      await assert.rejects(
        () =>
          processDocument(
            { filePath: bomPdfAsTxt, mimeType: TXT_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );
      await assert.rejects(() => fs.access(bomPdfAsTxt), { code: 'ENOENT' });
    });

    it('handles case-variant root paths consistently in tempFileCleanup on Windows', async (t) => {
      const stagedFile = path.join(stagingDir, 'case-check.txt');
      await fs.writeFile(stagedFile, 'hello', 'utf8');

      if (process.platform === 'win32') {
        const swappedCaseUploadDir = stagingDir.replace(/^[A-Za-z]:/, (drive) =>
          drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase()
        );
        const ownership = await verifyOwnedTempFile(stagedFile, swappedCaseUploadDir);
        assert.equal(ownership.owned, true);
      } else {
        const realRealpath = fs.realpath.bind(fs);
        t.mock.method(fs, 'realpath', async (target, ...rest) => realRealpath(target, ...rest));
      }

      const cleanupResult = await cleanupTempFile(stagedFile, stagingDir);
      assert.equal(cleanupResult.deleted, true);
    });
  });

  describe('validation, security, and tokenizer unavailability', () => {
    it('rejects unsupported MIME types and mismatched file signatures', async () => {
      const txtFile = path.join(stagingDir, 'note.txt');
      await fs.writeFile(txtFile, 'Plain text content', 'utf8');

      await assert.rejects(
        () =>
          processDocument(
            { filePath: txtFile, mimeType: 'application/javascript' },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.UNSUPPORTED_FILE_TYPE
      );

      // Sending plain text as PDF must fail signature check and still clean up temp file
      await assert.rejects(
        () =>
          processDocument(
            { filePath: txtFile, mimeType: PDF_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.FILE_TYPE_MISMATCH
      );
      await assert.rejects(() => fs.access(txtFile), { code: 'ENOENT' });
    });

    it('blocks path traversal and never deletes persistent files outside stagingDir', async () => {
      const persistentFile = path.join(persistentDir, 'official-handbook.txt');
      await fs.writeFile(persistentFile, 'Important persistent institutional data.', 'utf8');

      const traversalPath = path.join(stagingDir, '..', 'persistent', 'official-handbook.txt');

      await assert.rejects(
        () =>
          processDocument(
            { filePath: traversalPath, mimeType: TXT_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => {
          assert.equal(err.code, ERROR_CODES.INVALID_FILE);
          assert.ok(!err.message.includes(persistentDir));
          return true;
        }
      );

      // Persistent file outside uploadDir must remain intact
      const stillThere = await fs.readFile(persistentFile, 'utf8');
      assert.equal(stillThere, 'Important persistent institutional data.');

      // Direct cleanup call must also refuse paths outside stagingDir
      const cleanupResult = await cleanupTempFile(persistentFile, stagingDir);
      assert.equal(cleanupResult.deleted, false);
      assert.equal(cleanupResult.reason, 'NOT_OWNED');
    });

    it('blocks symlink/realpath escape from stagingDir', async (t) => {
      const outsideFile = path.join(persistentDir, 'secret.txt');
      await fs.writeFile(outsideFile, 'Secret outside staging.', 'utf8');

      const stagedLink = path.join(stagingDir, 'escape-link.txt');
      await fs.writeFile(stagedLink, 'placeholder', 'utf8');

      const realLstat = fs.lstat.bind(fs);
      const realRealpath = fs.realpath.bind(fs);

      t.mock.method(fs, 'lstat', async (targetPath, ...rest) => {
        const stats = await realLstat(targetPath, ...rest);
        if (path.resolve(targetPath) === path.resolve(stagedLink)) {
          return Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, {
            isSymbolicLink: () => true
          });
        }
        return stats;
      });

      t.mock.method(fs, 'realpath', async (targetPath, ...rest) => {
        if (path.resolve(targetPath) === path.resolve(stagedLink)) {
          return outsideFile;
        }
        return realRealpath(targetPath, ...rest);
      });

      await assert.rejects(
        () =>
          processDocument(
            { filePath: stagedLink, mimeType: TXT_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.INVALID_FILE
      );

      // Outside file must remain untouched
      const content = await fs.readFile(outsideFile, 'utf8');
      assert.equal(content, 'Secret outside staging.');
    });

    it('protects .gitkeep inside stagingDir', async () => {
      const gitkeepPath = path.join(stagingDir, '.gitkeep');
      await fs.writeFile(gitkeepPath, '', 'utf8');

      await assert.rejects(
        () =>
          processDocument(
            { filePath: gitkeepPath, mimeType: TXT_MIME },
            { uploadDir: stagingDir, countTokens: deterministicTestTokenizer }
          ),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.INVALID_FILE
      );
      await fs.access(gitkeepPath);
    });

    it('throws TOKENIZER_UNAVAILABLE when Google tokenizer is not wired and still cleans up temp file', async () => {
      const stagedTxt = path.join(stagingDir, 'needs-tokenizer.txt');
      await fs.writeFile(stagedTxt, 'Campus library rules.', 'utf8');

      // Extraction-only works without tokenizer
      const extracted = await extractDocument(
        { filePath: stagedTxt, mimeType: TXT_MIME },
        { uploadDir: stagingDir, cleanupTempFile: false }
      );
      assert.equal(extracted.pageCount, null);
      assert.equal(extracted.segments.length, 1);

      // Full processDocument fails safely with TOKENIZER_UNAVAILABLE and cleans up staged file
      await assert.rejects(
        () => processDocument({ filePath: stagedTxt, mimeType: TXT_MIME }, { uploadDir: stagingDir }),
        (err) => err instanceof DocumentProcessingError && err.code === ERROR_CODES.TOKENIZER_UNAVAILABLE
      );

      await assert.rejects(() => fs.access(stagedTxt), { code: 'ENOENT' });
    });
  });
});
