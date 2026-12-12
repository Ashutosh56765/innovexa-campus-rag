const express = require('express');
const { z } = require('zod');
const Document = require('../models/Document');
const { askHelpdeskQuestion } = require('../controllers/chatController');
const { authenticate } = require('../middleware/authMiddleware');
const { chatLimiter } = require('../middleware/rateLimitMiddleware');
const { objectIdSchema, validateRequest } = require('../middleware/validateMiddleware');

const router = express.Router();

const chatFiltersSchema = z.strictObject({
  documentType: z
    .enum(Document.TYPES, {
      error: 'documentType must be official or personal.',
    })
    .optional(),
  category: z
    .enum(Document.CATEGORIES, {
      error: 'category must be handbook, exam_schedule, syllabus, circular, or other.',
    })
    .optional(),
  documentIds: z
    .array(objectIdSchema)
    .max(50, 'Cannot filter by more than 50 documentIds.')
    .optional(),
});

const chatRequestSchema = z.strictObject({
  question: z
    .string({ error: 'Question is required.' })
    .trim()
    .min(1, 'Question cannot be empty.')
    .max(2000, 'Question cannot exceed 2000 characters.'),
  filters: chatFiltersSchema.optional(),
});

router.post(
  '/',
  authenticate,
  chatLimiter,
  validateRequest({ body: chatRequestSchema }),
  askHelpdeskQuestion
);

module.exports = router;
