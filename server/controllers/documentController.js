const mongoose = require('mongoose');
const { env } = require('../config/env');
const Document = require('../models/Document');
const DocumentChunk = require('../models/DocumentChunk');
const AppError = require('../utils/AppError');
const { cleanupTempFile, resolveUploadDir } = require('../middleware/uploadMiddleware');
const { sanitizeDocumentName } = require('../utils/fileValidation');
const { mapRagError } = require('../utils/ragErrorMapper');
const { toSafeClientError } = require('../middleware/errorMiddleware');
const docProcessingService = require('../services/documentProcessing');
const ragService = require('../services/rag');

const STAFF_OR_ADMIN_ROLES = new Set(['admin', 'staff']);
const EMBED_BATCH_MAX_CHUNKS = 100;
const EMBED_BATCH_MAX_CHARS = 200000;

function formatDocumentResponse(doc) {
  return {
    id: String(doc._id),
    documentName: doc.documentName,
    category: doc.category,
    mimeType: doc.mimeType,
    fileSizeBytes: doc.fileSizeBytes,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount,
    status: doc.status,
    documentType: doc.documentType,
    ownerId: doc.ownerId ? String(doc.ownerId) : null,
    uploadedBy: doc.uploadedBy ? String(doc.uploadedBy) : null,
    uploadedAt: doc.uploadedAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Builds an access-controlled MongoDB query filter for listing documents.
 * Students and other users can never view another user's personal documents.
 */
function buildDocumentListFilter(userId, { documentType, category }) {
  const ownerObjectId = new mongoose.Types.ObjectId(userId);
  const filter = {};

  if (documentType === 'official') {
    filter.documentType = 'official';
  } else if (documentType === 'personal') {
    filter.documentType = 'personal';
    filter.ownerId = ownerObjectId;
  } else {
    filter.$or = [
      { documentType: 'official' },
      { documentType: 'personal', ownerId: ownerObjectId },
    ];
  }

  if (category) {
    filter.category = category;
  }

  return filter;
}

function isTransactionUnsupportedError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }

  if (err.code === 20 || err.codeName === 'IllegalOperation') {
    return true;
  }

  const message = String(err.message || '');
  return (
    /Transaction numbers are only allowed on a replica set/i.test(message) ||
    /sessions are not supported/i.test(message) ||
    /This MongoDB deployment does not support/i.test(message)
  );
}

async function deleteDocumentAndChunksWithoutTransaction(document) {
  const chunkResult = await DocumentChunk.deleteMany({ documentId: document._id });
  const deletedDocument = await Document.findOneAndDelete({
    _id: document._id,
    documentType: document.documentType,
    ownerId: document.ownerId ?? null,
  });

  if (!deletedDocument) {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
  }

  return chunkResult?.deletedCount ?? 0;
}

async function deleteDocumentAndChunksWithFallback(document) {
  if (typeof mongoose.startSession !== 'function' || mongoose.connection?.readyState !== 1) {
    return deleteDocumentAndChunksWithoutTransaction(document);
  }

  const session = await mongoose.startSession();
  let deletedChunksCount = 0;

  try {
    session.startTransaction();

    const chunkResult = await DocumentChunk.deleteMany(
      { documentId: document._id },
      { session }
    );
    const deletedDocument = await Document.findOneAndDelete(
      {
        _id: document._id,
        documentType: document.documentType,
        ownerId: document.ownerId ?? null,
      },
      { session }
    );

    if (!deletedDocument) {
      throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    }

    await session.commitTransaction();
    deletedChunksCount = chunkResult?.deletedCount ?? 0;
    return deletedChunksCount;
  } catch (err) {
    if (typeof session.inTransaction === 'function' && session.inTransaction()) {
      try {
        await session.abortTransaction();
      } catch {
        // Preserve the original failure if abortTransaction also errors
      }
    }

    if (isTransactionUnsupportedError(err)) {
      return deleteDocumentAndChunksWithoutTransaction(document);
    }

    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Embeds extracted document chunks in bounded batches matching Member 4's RAG limits.
 */
async function generateChunkEmbeddingsInBatches(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new AppError(422, 'EMPTY_DOCUMENT_TEXT', 'Document produced no indexable chunks.');
  }

  const allVectors = [];
  let expectedDim = null;
  let index = 0;

  while (index < chunks.length) {
    const batch = [];
    let batchChars = 0;

    while (index < chunks.length && batch.length < EMBED_BATCH_MAX_CHUNKS) {
      const text = typeof chunks[index]?.text === 'string' ? chunks[index].text.trim() : '';
      if (!text) {
        throw new AppError(422, 'EMPTY_DOCUMENT_TEXT', 'Document contains an empty chunk.');
      }
      if (batch.length > 0 && batchChars + text.length > EMBED_BATCH_MAX_CHARS) {
        break;
      }
      batch.push({ content: text });
      batchChars += text.length;
      index += 1;
    }

    const batchVectors = await ragService.embedChunks(batch);
    if (!Array.isArray(batchVectors) || batchVectors.length !== batch.length) {
      throw new AppError(502, 'RAG_EMBEDDING_ERROR', 'Embedding service returned an unexpected vector count.');
    }

    for (const vec of batchVectors) {
      if (!Array.isArray(vec) || vec.length === 0) {
        throw new AppError(502, 'RAG_EMBEDDING_ERROR', 'Embedding service returned an invalid vector.');
      }
      if (expectedDim === null) {
        expectedDim = vec.length;
      } else if (vec.length !== expectedDim) {
        throw new AppError(502, 'RAG_EMBEDDING_ERROR', 'Embedding dimensions were inconsistent across batches.');
      }
      allVectors.push(vec);
    }
  }

  return allVectors;
}

function buildChunkPayloads(createdDoc, chunks, embeddings) {
  return chunks.map((chunk, idx) =>
    DocumentChunk.buildFromParent(createdDoc, {
      pageNumber: chunk.pageNumber ?? null,
      sectionTitle:
        typeof chunk.section === 'string' && chunk.section.trim()
          ? chunk.section.trim()
          : 'General',
      chunkIndex: chunk.chunkIndex,
      content: chunk.text,
      embedding: embeddings[idx],
    })
  );
}

async function persistDocumentAndChunksWithoutTransaction(documentPayload, chunks, embeddings) {
  const createdDoc = await Document.create(documentPayload);
  const chunkPayloads = buildChunkPayloads(createdDoc, chunks, embeddings);

  try {
    await DocumentChunk.insertMany(chunkPayloads, { ordered: true });
    return createdDoc;
  } catch (err) {
    await DocumentChunk.deleteMany({ documentId: createdDoc._id }).catch(() => {});
    await Document.deleteOne({ _id: createdDoc._id }).catch(() => {});
    throw err;
  }
}

async function persistDocumentAndChunksWithFallback(documentPayload, chunks, embeddings) {
  if (typeof mongoose.startSession !== 'function' || mongoose.connection?.readyState !== 1) {
    return persistDocumentAndChunksWithoutTransaction(documentPayload, chunks, embeddings);
  }

  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const [createdDoc] = await Document.create([documentPayload], { session });
    const chunkPayloads = buildChunkPayloads(createdDoc, chunks, embeddings);
    await DocumentChunk.insertMany(chunkPayloads, { session, ordered: true });
    await session.commitTransaction();
    return createdDoc;
  } catch (err) {
    if (typeof session.inTransaction === 'function' && session.inTransaction()) {
      try {
        await session.abortTransaction();
      } catch {
        // Preserve original error
      }
    }

    if (isTransactionUnsupportedError(err)) {
      return persistDocumentAndChunksWithoutTransaction(documentPayload, chunks, embeddings);
    }

    throw err;
  } finally {
    await session.endSession();
  }
}

function formatUploadedDocumentSummary(createdDoc) {
  return {
    documentId: String(createdDoc._id),
    documentName: createdDoc.documentName,
    documentType: createdDoc.documentType,
    category: createdDoc.category,
    pageCount: createdDoc.pageCount ?? null,
    chunkCount: createdDoc.chunkCount,
    status: createdDoc.status,
  };
}

async function processAndPersistSingleFile({
  file,
  userObjectId,
  documentType,
  category,
  ownerId,
  title,
}) {
  const stagedPath = file?.path;
  if (!stagedPath) {
    throw new AppError(400, 'FILE_REQUIRED', 'A document file is required.');
  }

  try {
    const normalizedMimeType = String(file.mimetype || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const documentName =
      typeof title === 'string' && title.trim()
        ? sanitizeDocumentName(title)
        : file.sanitizedDocumentName || sanitizeDocumentName(file.originalname);

    const processed = await docProcessingService.processDocument(
      {
        filePath: stagedPath,
        mimeType: normalizedMimeType,
      },
      {
        uploadDir: resolveUploadDir(),
        maxFileBytes: Math.floor(env.MAX_UPLOAD_SIZE_MB * 1024 * 1024),
      }
    );

    const embeddings = await generateChunkEmbeddingsInBatches(processed.chunks);

    const documentPayload = {
      documentName,
      category,
      mimeType: normalizedMimeType,
      fileSizeBytes: file.size,
      pageCount: processed.pageCount ?? null,
      chunkCount: processed.chunks.length,
      status: 'indexed',
      documentType,
      ownerId,
      uploadedBy: userObjectId,
    };

    const createdDoc = await persistDocumentAndChunksWithFallback(
      documentPayload,
      processed.chunks,
      embeddings
    );

    return formatUploadedDocumentSummary(createdDoc);
  } finally {
    await cleanupTempFile(stagedPath).catch(() => {});
  }
}

/**
 * POST /api/documents
 * Uploads, validates, extracts, chunks, embeds, and persists one (single-file) or
 * up to 10 (batch) official/personal documents.
 * Guarantees server-assigned ownership, rollback on failure, per-file status, and temp cleanup.
 */
async function uploadDocument(req, res, next) {
  const stagedFiles = Array.isArray(req.uploadedFiles)
    ? req.uploadedFiles
    : req.file
      ? [req.file]
      : [];

  try {
    if (!req.user || !mongoose.isValidObjectId(req.user.id)) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    }

    if (stagedFiles.length === 0) {
      return next(new AppError(400, 'FILE_REQUIRED', 'A document file is required.'));
    }

    const { documentType, category = 'other', title } = req.body;

    if (documentType === 'official' && !STAFF_OR_ADMIN_ROLES.has(req.user.role)) {
      return next(
        new AppError(
          403,
          'FORBIDDEN',
          'Only staff or admin users can upload official documents.'
        )
      );
    }

    const userObjectId = new mongoose.Types.ObjectId(req.user.id);
    const ownerId = documentType === 'personal' ? userObjectId : null;

    if (!req.isBatchUpload && stagedFiles.length === 1) {
      const uploadedSummary = await processAndPersistSingleFile({
        file: stagedFiles[0],
        userObjectId,
        documentType,
        category,
        ownerId,
        title,
      });

      return res.status(201).json({
        success: true,
        message: 'Document uploaded and indexed successfully.',
        data: uploadedSummary,
      });
    }

    const results = [];
    const uploadedDocuments = [];

    for (const item of stagedFiles) {
      const safeFileName =
        item.sanitizedDocumentName || sanitizeDocumentName(item.originalname);

      if (item.validationError) {
        results.push({
          fileName: safeFileName,
          status: 'failed',
          error: {
            code: item.validationError.code || 'UPLOAD_ERROR',
            message: item.validationError.message || 'File validation failed.',
          },
          _statusCode: item.validationError.statusCode || 400,
        });
        continue;
      }

      try {
        const uploadedSummary = await processAndPersistSingleFile({
          file: item,
          userObjectId,
          documentType,
          category,
          ownerId,
          title: stagedFiles.length === 1 ? title : undefined,
        });

        uploadedDocuments.push(uploadedSummary);
        results.push({
          fileName: uploadedSummary.documentName,
          status: uploadedSummary.status || 'indexed',
          document: uploadedSummary,
        });
      } catch (err) {
        const safeErr = toSafeClientError(mapRagError(err));
        results.push({
          fileName: safeFileName,
          status: 'failed',
          error: {
            code: safeErr.code,
            message: safeErr.message,
          },
          _statusCode: safeErr.statusCode,
        });
      }
    }

    const summary = {
      total: results.length,
      succeeded: uploadedDocuments.length,
      failed: results.length - uploadedDocuments.length,
    };

    const sanitizedResults = results.map((entry) => {
      if (!entry._statusCode) {
        return entry;
      }
      const { _statusCode, ...rest } = entry;
      return rest;
    });

    if (summary.succeeded === 0) {
      const firstFailed = results.find((entry) => entry.status === 'failed');
      const failureStatus = firstFailed?._statusCode || 400;
      const failureError = firstFailed?.error || {
        code: 'UPLOAD_ERROR',
        message: 'All uploaded files failed validation or processing.',
      };

      return res.status(failureStatus).json({
        error: failureError,
        data: {
          results: sanitizedResults,
          documents: [],
          summary,
        },
      });
    }

    if (summary.failed > 0) {
      return res.status(207).json({
        success: true,
        message: `Uploaded ${summary.succeeded} of ${summary.total} documents; ${summary.failed} failed.`,
        data: {
          results: sanitizedResults,
          documents: uploadedDocuments,
          summary,
        },
      });
    }

    return res.status(201).json({
      success: true,
      message: `${summary.succeeded} document(s) uploaded and indexed successfully.`,
      data: {
        results: sanitizedResults,
        documents: uploadedDocuments,
        summary,
      },
    });
  } catch (err) {
    return next(mapRagError(err));
  } finally {
    await Promise.allSettled(
      stagedFiles
        .map((f) => f?.path)
        .filter((p) => typeof p === 'string' && p.trim().length > 0)
        .map((p) => cleanupTempFile(p))
    );
  }
}

/**
 * GET /api/documents
 * Lists official documents and the authenticated user's own personal documents
 * with optional documentType/category filtering and pagination.
 */
async function listDocuments(req, res, next) {
  try {
    if (!req.user || !mongoose.isValidObjectId(req.user.id)) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    }

    const { page, limit, documentType, category } = req.query;
    const filter = buildDocumentListFilter(req.user.id, { documentType, category });
    const skip = (page - 1) * limit;

    const [documents, totalItems] = await Promise.all([
      Document.find(filter)
        .select('-__v')
        .sort({ uploadedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Document.countDocuments(filter),
    ]);

    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);

    return res.status(200).json({
      success: true,
      message: 'Documents retrieved successfully.',
      data: {
        documents: documents.map(formatDocumentResponse),
        pagination: {
          page,
          limit,
          totalItems,
          totalPages,
          hasNextPage: totalPages > 0 && page < totalPages,
          hasPrevPage: page > 1,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/documents/:id
 * Deletes a document and its associated chunks after verifying role and ownership.
 */
async function deleteDocument(req, res, next) {
  try {
    if (!req.user || !mongoose.isValidObjectId(req.user.id)) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
    }

    const { id } = req.params;
    const document = await Document.findById(id).select('_id documentType ownerId').lean();

    if (!document) {
      return next(new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.'));
    }

    if (document.documentType === 'official') {
      if (!STAFF_OR_ADMIN_ROLES.has(req.user.role)) {
        return next(
          new AppError(
            403,
            'FORBIDDEN',
            'Only staff or admin users can delete official documents.'
          )
        );
      }
    } else if (document.documentType === 'personal') {
      const isOwner = Boolean(document.ownerId) && String(document.ownerId) === String(req.user.id);
      if (!isOwner) {
        return next(
          new AppError(403, 'FORBIDDEN', 'You do not have permission to delete this document.')
        );
      }
    } else {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to delete this document.')
      );
    }

    const deletedChunksCount = await deleteDocumentAndChunksWithFallback(document);

    return res.status(200).json({
      success: true,
      message: 'Document deleted successfully.',
      data: {
        deletedDocumentId: String(document._id),
        deletedChunksCount,
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadDocument,
  listDocuments,
  deleteDocument,
};
