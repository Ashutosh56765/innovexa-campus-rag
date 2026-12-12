const express = require('express');
const { z } = require('zod');
const Document = require('../models/Document');
const { listDocuments, deleteDocument } = require('../controllers/documentController');
const { authenticate } = require('../middleware/authMiddleware');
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
