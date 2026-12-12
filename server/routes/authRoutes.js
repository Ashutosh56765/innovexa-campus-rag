const express = require('express');
const { z } = require('zod');
const { register, login, getMe } = require('../controllers/authController');
const { authenticate } = require('../middleware/authMiddleware');
const { authLimiter } = require('../middleware/rateLimitMiddleware');
const { validateRequest } = require('../middleware/validateMiddleware');

const router = express.Router();

const emailSchema = z
  .string({ error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .email('Please provide a valid email address.')
  .max(254, 'Email cannot exceed 254 characters.');

const registerSchema = z.strictObject({
  name: z
    .string({ error: 'Name is required.' })
    .trim()
    .min(2, 'Name must be at least 2 characters long.')
    .max(100, 'Name cannot exceed 100 characters.'),
  email: emailSchema,
  password: z
    .string({ error: 'Password is required.' })
    .min(8, 'Password must be at least 8 characters long.')
    .max(72, 'Password cannot exceed 72 characters.')
    .refine((val) => val.trim().length >= 8, {
      message: 'Password cannot be mostly whitespace.',
    }),
});

const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: 'Password is required.' })
    .min(1, 'Password is required.')
    .max(72, 'Password cannot exceed 72 characters.'),
});

router.post('/register', authLimiter, validateRequest({ body: registerSchema }), register);
router.post('/login', authLimiter, validateRequest({ body: loginSchema }), login);
router.get('/me', authenticate, getMe);

module.exports = router;
