const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const { env } = require('./config/env');
const { configureTokenizer } = require('./services/documentProcessing');
const { countTokens } = require('./utils/tokenCounter');
const apiRoutes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/errorMiddleware');

// Wire the shared Gemini token counter once during backend initialization
configureTokenizer(countTokens);

const app = express();

// Trust proxy only when configured for a production reverse-proxy environment
app.set('trust proxy', env.TRUST_PROXY);

// Security headers
app.use(helmet());

// Restrict CORS to the configured frontend origin and allow HttpOnly cookies
app.use(
  cors({
    origin: env.CLIENT_ORIGIN,
    credentials: true,
  })
);

// Parse bounded JSON/URL-encoded payloads and cookies
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Baseline rate limiting for API routes, excluding GET /api/health probes
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) =>
    req.method === 'GET' && (req.path === '/health' || req.path === '/health/'),
  handler: (req, res) => {
    res.status(429).json({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please try again later.',
      },
    });
  },
});

app.use('/api', apiLimiter);
app.use('/api', apiRoutes);

// 404 and centralized error handling
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
