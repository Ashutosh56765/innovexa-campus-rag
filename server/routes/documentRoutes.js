const express = require('express');
const { z } = require('zod');
const Document = require('../models/Document');
const {
  uploadDocument,
  listDocuments,
  deleteDocument,
} = require('../controllers/documentController');
const { authenticate } = require('../middleware/authMiddleware');
const { uploadLimiter } = require('../middleware/rateLimitMiddleware');
const { uploadDocumentFile } = require('../middleware/uploadMiddleware');
const { objectIdSchema, validateRequest } = require('../middleware/validateMiddleware');

const router = express.Router();

const emptyToUndefined = (val) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const positiveIntQuerySchema = (fieldLabel, defaultValue, maxValue) =>
  z.preprocess(
    emptyToUndefined,
    z
      .string({ error: `${fieldLabel} must be a positive integer.` })
      .trim()
      .regex(/^\d+$/, `${fieldLabel} must be a positive integer.`)
      .transform((val) => Number(val))
      .pipe(
        z
          .number()
          .int(`${fieldLabel} must be a positive integer.`)
          .min(1, `${fieldLabel} must be at least 1.`)
          .max(maxValue, `${fieldLabel} cannot exceed ${maxValue}.`)
      )
      .optional()
      .default(defaultValue)
  );

const listDocumentsQuerySchema = z.strictObject({
  page: positiveIntQuerySchema('page', 1, 10000),
  limit: positiveIntQuerySchema('limit', 20, 100),
  documentType: z.preprocess(
    emptyToUndefined,
    z
      .enum(Document.TYPES, {
        error: 'documentType must be official or personal.',
      })
      .optional()
  ),
  category: z.preprocess(
    emptyToUndefined,
    z
      .enum(Document.CATEGORIES, {
        error: 'category must be handbook, exam_schedule, syllabus, circular, or other.',
      })
      .optional()
  ),
});

const documentIdParamsSchema = z.strictObject({
  id: objectIdSchema,
});

const uploadDocumentBodySchema = z.strictObject({
  documentType: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
    z.enum(Document.TYPES, {
      error: 'documentType must be official or personal.',
    })
  ),
  category: z
    .preprocess(
      emptyToUndefined,
      z.enum(Document.CATEGORIES, {
        error: 'category must be handbook, exam_schedule, syllabus, circular, or other.',
      })
    )
    .optional()
    .default('other'),
  title: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1, 'title cannot be empty.').max(255, 'title cannot exceed 255 characters.').optional()
  ),
});

router.post(
  '/',
  authenticate,
  uploadLimiter,
  uploadDocumentFile,
  validateRequest({ body: uploadDocumentBodySchema }),
  uploadDocument
);

router.get(
  '/',
  authenticate,
  validateRequest({ query: listDocumentsQuerySchema }),
  listDocuments
);

router.delete(
  '/:id',
  authenticate,
  validateRequest({ params: documentIdParamsSchema }),
  deleteDocument
);

module.exports = router;
