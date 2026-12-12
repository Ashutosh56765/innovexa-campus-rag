const mongoose = require('mongoose');
const Document = require('./Document');

function stripVersionKey(_doc, ret) {
  delete ret.__v;
  return ret;
}

const documentChunkSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: [true, 'documentId is required.'],
    },
    documentName: {
      type: String,
      required: [true, 'documentName is required.'],
      trim: true,
      minlength: [1, 'documentName cannot be empty.'],
      maxlength: [255, 'documentName cannot exceed 255 characters.'],
    },
    category: {
      type: String,
      enum: {
        values: Document.CATEGORIES,
        message: 'Category must be handbook, exam_schedule, syllabus, circular, or other.',
      },
      required: [true, 'Document category is required.'],
    },
    pageNumber: {
      type: Number,
      required: [
        function isPageNumberDefined() {
          return this.pageNumber !== null;
        },
        'pageNumber is required.',
      ],
      validate: {
        validator: (value) => value === null || (Number.isInteger(value) && value >= 1),
        message: 'pageNumber must be null or a positive integer.',
      },
    },
    sectionTitle: {
      type: String,
      trim: true,
      default: 'General',
      maxlength: [255, 'sectionTitle cannot exceed 255 characters.'],
    },
    chunkIndex: {
      type: Number,
      required: [true, 'chunkIndex is required.'],
      min: [0, 'chunkIndex cannot be negative.'],
      validate: {
        validator: Number.isInteger,
        message: 'chunkIndex must be an integer.',
      },
    },
    content: {
      type: String,
      required: [true, 'Chunk content is required.'],
      validate: {
        validator: (value) => typeof value === 'string' && value.trim().length > 0,
        message: 'Chunk content cannot be empty.',
      },
    },
    embedding: {
      type: [Number],
      required: [true, 'Embedding vector is required.'],
      validate: {
        validator: (arr) =>
          Array.isArray(arr) &&
          arr.length > 0 &&
          arr.every((val) => typeof val === 'number' && Number.isFinite(val)),
        message: 'Embedding must be a non-empty array of finite numbers.',
      },
    },
    documentType: {
      type: String,
      enum: {
        values: Document.TYPES,
        message: 'Document type must be official or personal.',
      },
      required: [true, 'Document type is required.'],
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    collection: 'document_chunks',
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
    toJSON: { transform: stripVersionKey },
    toObject: { transform: stripVersionKey },
  }
);

// Unique chunk ordering per document and fast cascade deletes on documentId
documentChunkSchema.index({ documentId: 1, chunkIndex: 1 }, { unique: true });

// Pre-retrieval ownership and category filter index (Atlas Vector Search indexes embedding separately)
documentChunkSchema.index({ documentType: 1, ownerId: 1, category: 1 });

/**
 * Verifies that a chunk mirrors its parent Document's metadata and ownership fields.
 */
documentChunkSchema.statics.assertMatchesParent = function assertMatchesParent(chunk, parentDoc) {
  if (!chunk || !parentDoc) {
    throw new Error('Both chunk and parentDoc are required for metadata consistency verification.');
  }

  const chunkDocId = String(chunk.documentId);
  const parentDocId = String(parentDoc._id);
  const chunkOwnerId = chunk.ownerId ? String(chunk.ownerId) : null;
  const parentOwnerId = parentDoc.ownerId ? String(parentDoc.ownerId) : null;

  if (
    chunkDocId !== parentDocId ||
    chunk.documentName !== parentDoc.documentName ||
    chunk.category !== parentDoc.category ||
    chunk.documentType !== parentDoc.documentType ||
    chunkOwnerId !== parentOwnerId
  ) {
    throw new Error('DocumentChunk metadata does not match parent Document.');
  }
};

/**
 * Builds a DocumentChunk payload mirroring ownership and metadata from a parent Document.
 */
documentChunkSchema.statics.buildFromParent = function buildFromParent(parentDoc, chunkData) {
  return {
    documentId: parentDoc._id,
    documentName: parentDoc.documentName,
    category: parentDoc.category,
    documentType: parentDoc.documentType,
    ownerId: parentDoc.documentType === 'personal' ? parentDoc.ownerId : null,
    pageNumber: chunkData.pageNumber,
    sectionTitle: chunkData.sectionTitle || 'General',
    chunkIndex: chunkData.chunkIndex,
    content: chunkData.content,
    embedding: chunkData.embedding,
  };
};

documentChunkSchema.pre('validate', function enforceChunkOwnership() {
  Document.validateOwnershipConsistency(this);
});

const DocumentChunk =
  mongoose.models.DocumentChunk || mongoose.model('DocumentChunk', documentChunkSchema);

module.exports = DocumentChunk;
