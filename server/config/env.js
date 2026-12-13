const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { z } = require('zod');

// Load server/.env first, then root .env as fallback; existing process.env always wins
for (const envPath of [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../../.env'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

const emptyToUndefined = (val) => {
  if (typeof val === 'string' && val.trim() === '') {
    return undefined;
  }
  return val;
};

const optionalNonEmptyString = () =>
  z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const mongoUriSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine(
      (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
      { message: 'MONGODB_URI must be a valid mongodb:// or mongodb+srv:// connection string' }
    )
    .optional()
);

const ALLOWED_TRUST_PROXY_PRESETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

const trustProxySchema = z.preprocess((val) => {
  const normalized = emptyToUndefined(val);
  if (normalized === undefined) {
    return false;
  }
  if (typeof normalized === 'boolean' || typeof normalized === 'number') {
    return normalized;
  }
  if (typeof normalized === 'string') {
    const trimmed = normalized.trim().toLowerCase();
    if (trimmed === 'false' || trimmed === '0') {
      return false;
    }
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }
    if (ALLOWED_TRUST_PROXY_PRESETS.has(trimmed)) {
      return trimmed;
    }
  }
  return normalized;
}, z.union([
  z.literal(false),
  z.number().int().min(1).max(10),
  z.enum(['loopback', 'linklocal', 'uniquelocal']),
]));

const envSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'test', 'production']).default('development')
  ),
  PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(65535).default(5000)
  ),
  CLIENT_ORIGIN: z.preprocess(
    emptyToUndefined,
    z.string().trim().url().default('http://localhost:5173')
  ),
  TRUST_PROXY: trustProxySchema,
  MONGODB_URI: mongoUriSchema,
  MONGODB_DB_NAME: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('innovexa')
  ),
  MONGODB_VECTOR_INDEX_NAME: optionalNonEmptyString(),
  GEMINI_API_KEY: optionalNonEmptyString(),
  GEMINI_EMBEDDING_MODEL: optionalNonEmptyString(),
  GEMINI_GENERATION_MODEL: optionalNonEmptyString(),
  GEMINI_EMBEDDING_DIMENSIONS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(8192).optional()
  ),
  UPLOAD_DIR: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('server/uploads')
  ),
  MAX_UPLOAD_SIZE_MB: z.preprocess(
    emptyToUndefined,
    z.coerce.number().positive().max(100).default(10)
  ),
  MAX_PDF_PAGES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(5000).optional()
  ),
  JWT_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine((val) => val.trim().length >= 32, {
        message: 'JWT_SECRET must be at least 32 characters long',
      })
      .refine(
        (val) =>
          ![
            'replace_with_a_random_secret_of_at_least_32_characters',
            'your_jwt_secret_here',
          ].includes(val.trim()),
        { message: 'JWT_SECRET must not use a documentation placeholder value' }
      )
      .optional()
  ),
  JWT_EXPIRES_IN: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('7d')
  ),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${issues}`);
}

const effectiveTrustProxy =
  parsed.data.NODE_ENV === 'production' ? parsed.data.TRUST_PROXY : false;

const env = Object.freeze({
  ...parsed.data,
  TRUST_PROXY: effectiveTrustProxy,
});

/**
 * Ensures required environment variables are present before starting the server.
 * Logs only variable names—never raw secret values.
 */
function assertRequiredEnv(keys) {
  const missing = keys.filter((key) => !env[key] || String(env[key]).trim() === '');
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. Configure them in your local .env file.`
    );
  }
}

module.exports = {
  env,
  assertRequiredEnv,
};
