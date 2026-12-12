'use strict';

const fs = require('node:fs/promises');
const { DocumentProcessingError, ERROR_CODES } = require('../errors');

const EOCD_SIGNATURE = 0x06054b50; // "PK\x05\x06"
const CD_HEADER_SIGNATURE = 0x02014b50; // "PK\x01\x02"
const EOCD_MIN_SIZE = 22;
const EOCD_MAX_COMMENT_SIZE = 65535;
const CD_HEADER_MIN_SIZE = 46;
const ZIP64_UINT16_SENTINEL = 0xffff;
const ZIP64_UINT32_SENTINEL = 0xffffffff;

const DEFAULT_MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB
const DEFAULT_MAX_ENTRY_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB
const DEFAULT_MAX_ZIP_ENTRIES = 1000;
const DEFAULT_MAX_CD_BYTES = 10 * 1024 * 1024; // 10 MB central directory bound
const DEFAULT_MAX_COMPRESSION_RATIO = 100;
const RATIO_CHECK_MIN_UNCOMPRESSED_BYTES = 1024 * 1024; // 1 MB

/**
 * Checks whether a ZIP entry name attempts Zip-Slip path traversal.
 * @param {string} entryName
 * @returns {boolean}
 */
function hasSuspiciousZipEntryName(entryName) {
  if (!entryName || entryName.includes('\0') || entryName.startsWith('/') || entryName.startsWith('\\')) {
    return true;
  }
  const segments = entryName.split(/[\\/]/);
  return segments.includes('..');
}

/**
 * Inspects a DOCX ZIP archive's End of Central Directory and Central Directory headers
 * without decompressing any payload bytes, blocking ZIP bombs and malformed archives.
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {number} [options.maxUncompressedBytes]
 * @param {number} [options.maxEntryUncompressedBytes]
 * @param {number} [options.maxEntries]
 * @param {number} [options.maxCompressionRatio]
 * @returns {Promise<{ entryCount: number, totalUncompressedBytes: number, totalCompressedBytes: number }>}
 */
async function inspectDocxZipMetadata(filePath, options = {}) {
  const maxUncompressedBytes = options.maxUncompressedBytes || DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxEntryUncompressedBytes =
    options.maxEntryUncompressedBytes || DEFAULT_MAX_ENTRY_UNCOMPRESSED_BYTES;
  const maxEntries = options.maxEntries || DEFAULT_MAX_ZIP_ENTRIES;
  const maxCompressionRatio = options.maxCompressionRatio || DEFAULT_MAX_COMPRESSION_RATIO;

  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const stats = await handle.stat();
    const fileSize = stats.size;

    if (fileSize < EOCD_MIN_SIZE) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Malformed DOCX archive: file is truncated.'
      );
    }

    const tailSize = Math.min(fileSize, EOCD_MIN_SIZE + EOCD_MAX_COMMENT_SIZE);
    const tailBuffer = Buffer.alloc(tailSize);
    const { bytesRead: tailBytesRead } = await handle.read(
      tailBuffer,
      0,
      tailSize,
      fileSize - tailSize
    );
    const tail = tailBuffer.subarray(0, tailBytesRead);

    let eocdOffset = -1;
    for (let pos = tail.length - EOCD_MIN_SIZE; pos >= 0; pos -= 1) {
      if (tail.readUInt32LE(pos) === EOCD_SIGNATURE) {
        const commentLen = tail.readUInt16LE(pos + 20);
        if (pos + EOCD_MIN_SIZE + commentLen === tail.length) {
          eocdOffset = pos;
          break;
        }
      }
    }

    if (eocdOffset === -1) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Malformed DOCX archive: ZIP End of Central Directory not found.'
      );
    }

    const diskNumber = tail.readUInt16LE(eocdOffset + 4);
    const cdStartDisk = tail.readUInt16LE(eocdOffset + 6);
    const entriesOnDisk = tail.readUInt16LE(eocdOffset + 8);
    const totalEntries = tail.readUInt16LE(eocdOffset + 10);
    const cdSize = tail.readUInt32LE(eocdOffset + 12);
    const cdOffset = tail.readUInt32LE(eocdOffset + 16);

    if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Multi-disk DOCX archives are not supported.'
      );
    }

    if (
      totalEntries === ZIP64_UINT16_SENTINEL ||
      cdSize === ZIP64_UINT32_SENTINEL ||
      cdOffset === ZIP64_UINT32_SENTINEL
    ) {
      throw new DocumentProcessingError(
        ERROR_CODES.DOCUMENT_TOO_LARGE,
        'DOCX archive exceeds standard ZIP size bounds.'
      );
    }

    if (totalEntries === 0) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'DOCX archive contains no entries.'
      );
    }

    if (totalEntries > maxEntries) {
      throw new DocumentProcessingError(
        ERROR_CODES.DOCUMENT_TOO_LARGE,
        'DOCX archive exceeds the maximum allowed entry count.'
      );
    }

    if (
      cdSize > DEFAULT_MAX_CD_BYTES ||
      cdSize < totalEntries * CD_HEADER_MIN_SIZE ||
      cdOffset + cdSize > fileSize
    ) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Malformed DOCX archive: invalid ZIP central directory bounds.'
      );
    }

    const cdBuffer = Buffer.alloc(cdSize);
    const { bytesRead: cdBytesRead } = await handle.read(cdBuffer, 0, cdSize, cdOffset);
    if (cdBytesRead !== cdSize) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Unable to read DOCX ZIP central directory.'
      );
    }

    let cursor = 0;
    let totalUncompressedBytes = 0;
    let totalCompressedBytes = 0;
    let hasWordDocumentXml = false;

    for (let i = 0; i < totalEntries; i += 1) {
      if (cursor + CD_HEADER_MIN_SIZE > cdBuffer.length) {
        throw new DocumentProcessingError(
          ERROR_CODES.EXTRACTION_FAILED,
          'Malformed DOCX archive: truncated central directory entry.'
        );
      }

      if (cdBuffer.readUInt32LE(cursor) !== CD_HEADER_SIGNATURE) {
        throw new DocumentProcessingError(
          ERROR_CODES.EXTRACTION_FAILED,
          'Malformed DOCX archive: invalid central directory header.'
        );
      }

      const compressedSize = cdBuffer.readUInt32LE(cursor + 20);
      const uncompressedSize = cdBuffer.readUInt32LE(cursor + 24);
      const nameLen = cdBuffer.readUInt16LE(cursor + 28);
      const extraLen = cdBuffer.readUInt16LE(cursor + 30);
      const commentLen = cdBuffer.readUInt16LE(cursor + 32);

      const nextCursor = cursor + CD_HEADER_MIN_SIZE + nameLen + extraLen + commentLen;
      if (nextCursor > cdBuffer.length) {
        throw new DocumentProcessingError(
          ERROR_CODES.EXTRACTION_FAILED,
          'Malformed DOCX archive: entry metadata exceeds central directory size.'
        );
      }

      if (
        compressedSize === ZIP64_UINT32_SENTINEL ||
        uncompressedSize === ZIP64_UINT32_SENTINEL
      ) {
        throw new DocumentProcessingError(
          ERROR_CODES.DOCUMENT_TOO_LARGE,
          'DOCX archive entry exceeds safe ZIP size bounds.'
        );
      }

      const entryName = cdBuffer.subarray(cursor + CD_HEADER_MIN_SIZE, cursor + CD_HEADER_MIN_SIZE + nameLen).toString('utf8');
      if (hasSuspiciousZipEntryName(entryName)) {
        throw new DocumentProcessingError(
          ERROR_CODES.EXTRACTION_FAILED,
          'DOCX archive contains an unsafe or invalid entry path.'
        );
      }

      if (entryName === 'word/document.xml') {
        hasWordDocumentXml = true;
      }

      if (uncompressedSize > maxEntryUncompressedBytes) {
        throw new DocumentProcessingError(
          ERROR_CODES.DOCUMENT_TOO_LARGE,
          'DOCX archive entry uncompressed size exceeds safety limit.'
        );
      }

      totalUncompressedBytes += uncompressedSize;
      totalCompressedBytes += compressedSize;

      if (totalUncompressedBytes > maxUncompressedBytes) {
        throw new DocumentProcessingError(
          ERROR_CODES.DOCUMENT_TOO_LARGE,
          'DOCX archive total uncompressed size exceeds safety limit.'
        );
      }

      cursor = nextCursor;
    }

    if (cursor !== cdBuffer.length) {
      throw new DocumentProcessingError(
        ERROR_CODES.EXTRACTION_FAILED,
        'Malformed DOCX archive: trailing central directory bytes detected.'
      );
    }

    if (
      totalUncompressedBytes > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES &&
      (totalCompressedBytes === 0 ||
        totalUncompressedBytes / totalCompressedBytes > maxCompressionRatio)
    ) {
      throw new DocumentProcessingError(
        ERROR_CODES.DOCUMENT_TOO_LARGE,
        'DOCX archive compression ratio exceeds safety threshold.'
      );
    }

    if (!hasWordDocumentXml) {
      throw new DocumentProcessingError(
        ERROR_CODES.FILE_TYPE_MISMATCH,
        'ZIP archive does not contain a valid DOCX document body.'
      );
    }

    return {
      entryCount: totalEntries,
      totalUncompressedBytes,
      totalCompressedBytes
    };
  } catch (err) {
    if (err instanceof DocumentProcessingError) {
      throw err;
    }
    throw new DocumentProcessingError(
      ERROR_CODES.EXTRACTION_FAILED,
      'Failed to inspect DOCX archive structure.'
    );
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }
}

module.exports = {
  inspectDocxZipMetadata,
  DEFAULT_MAX_UNCOMPRESSED_BYTES,
  DEFAULT_MAX_ENTRY_UNCOMPRESSED_BYTES,
  DEFAULT_MAX_ZIP_ENTRIES,
  DEFAULT_MAX_COMPRESSION_RATIO
};
