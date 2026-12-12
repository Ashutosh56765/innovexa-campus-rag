const mongoose = require('mongoose');
const Document = require('../models/Document');
const DocumentChunk = require('../models/DocumentChunk');
const AppError = require('../utils/AppError');

const STAFF_OR_ADMIN_ROLES = new Set(['admin', 'staff']);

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
  if (typeof mongoose.startSession !== 'function') {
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
  listDocuments,
  deleteDocument,
};
