const mongoose = require('mongoose');

const DOCUMENT_CATEGORIES = Object.freeze([
  'handbook',
  'exam_schedule',
  'syllabus',
  'circular',
  'other',
]);
const DOCUMENT_TYPES = Object.freeze(['official', 'personal']);
const DOCUMENT_STATUSES = Object.freeze(['processing', 'indexed', 'failed']);

function stripVersionKey(_doc, ret) {
  delete ret.__v;
  return ret;
}

/**
 * Enforces ownership consistency between `documentType` and `ownerId`:
 * - `personal` requires a non-null `ownerId`
 * - `official` requires `ownerId` to be `null`
 */
function validateOwnershipConsistency(doc) {
  if (doc.documentType === 'personal' && !doc.ownerId) {
    doc.invalidate('ownerId', 'Personal documents require an ownerId.');
  } else if (doc.documentType === 'official' && doc.ownerId !== null) {
    doc.invalidate('ownerId', 'Official documents must have ownerId set to null.');
  }
}

const documentSchema = new mongoose.Schema(
  {
    documentName: {
      type: String,
      required: [true, 'Document name is required.'],
      trim: true,
      minlength: [1, 'Document name cannot be empty.'],
      maxlength: [255, 'Document name cannot exceed 255 characters.'],
    },
    category: {
      type: String,
      enum: {
        values: DOCUMENT_CATEGORIES,
        message: 'Category must be handbook, exam_schedule, syllabus, circular, or other.',
      },
      default: 'other',
      required: [true, 'Document category is required.'],
    },
    mimeType: {
      type: String,
      required: [true, 'MIME type is required.'],
      trim: true,
    },
    fileSizeBytes: {
      type: Number,
      required: [true, 'File size in bytes is required.'],
      min: [1, 'File size must be at least 1 byte.'],
    },
    pageCount: {
      type: Number,
      default: 0,
      min: [0, 'Page count cannot be negative.'],
    },
    chunkCount: {
      type: Number,
      default: 0,
      min: [0, 'Chunk count cannot be negative.'],
    },
    status: {
      type: String,
      enum: {
        values: DOCUMENT_STATUSES,
        message: 'Status must be processing, indexed, or failed.',
      },
      default: 'processing',
      required: true,
    },
    documentType: {
      type: String,
      enum: {
        values: DOCUMENT_TYPES,
        message: 'Document type must be official or personal.',
      },
      required: [true, 'Document type is required.'],
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'uploadedBy is required.'],
    },
  },
  {
    collection: 'documents',
    timestamps: {
      createdAt: 'uploadedAt',
      updatedAt: 'updatedAt',
    },
    toJSON: { transform: stripVersionKey },
    toObject: { transform: stripVersionKey },
  }
);

documentSchema.index({ documentType: 1, ownerId: 1, uploadedAt: -1 });
documentSchema.index({ category: 1 });
documentSchema.index({ uploadedBy: 1 });

documentSchema.statics.CATEGORIES = DOCUMENT_CATEGORIES;
documentSchema.statics.TYPES = DOCUMENT_TYPES;
documentSchema.statics.STATUSES = DOCUMENT_STATUSES;
documentSchema.statics.validateOwnershipConsistency = validateOwnershipConsistency;

documentSchema.pre('validate', function enforceDocumentOwnership() {
  validateOwnershipConsistency(this);
});

const Document = mongoose.models.Document || mongoose.model('Document', documentSchema);

module.exports = Document;
