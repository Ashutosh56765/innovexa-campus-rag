const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { env } = require('../config/env');
const AppError = require('../utils/AppError');
const {
  getAllowedExtension,
  generateSafeStagingFilename,
  hasValidFileSignature,
  sanitizeDocumentName,
} = require('../utils/fileValidation');

const REPO_ROOT = path.resolve(__dirname, '../..');
const HEADER_INSPECTION_BYTES = 16;

function resolveUploadDir(uploadDir = env.UPLOAD_DIR) {
  const configured = String(uploadDir || 'server/uploads').trim() || 'server/uploads';
  return path.isAbsolute(configured)
    ? path.normalize(configured)
    : path.resolve(REPO_ROOT, configured);
}

function ensureUploadDirExists(dirPath = resolveUploadDir()) {
  fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}

/**
 * Safely deletes a temporary staged file inside the configured upload directory.
 * Ignores missing files (ENOENT) and refuses paths outside the upload directory.
 */
async function cleanupTempFile(filePath) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    return false;
  }

  const uploadDir = resolveUploadDir();
  const resolvedTarget = path.resolve(filePath);
  const relative = path.relative(uploadDir, resolvedTarget);

  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return false;
  }

  try {
    await fs.promises.unlink(resolvedTarget);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

async function readBufferForSignatureCheck(filePath, extension) {
  const stats = await fs.promises.stat(filePath);
  if (!stats.isFile() || stats.size <= 0) {
    return null;
  }

  if (extension === '.txt') {
    return fs.promises.readFile(filePath);
  }

  const readLength = Math.min(stats.size, HEADER_INSPECTION_BYTES);
  const buffer = Buffer.alloc(readLength);
  const handle = await fs.promises.open(filePath, 'r');

  try {
    const { bytesRead } = await handle.read(buffer, 0, readLength, 0);
    return bytesRead > 0 ? buffer.subarray(0, bytesRead) : null;
  } finally {
    await handle.close();
  }
}

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    try {
      const uploadDir = ensureUploadDirExists();
      cb(null, uploadDir);
    } catch (err) {
      cb(err);
    }
  },
  filename(_req, file, cb) {
    const ext = getAllowedExtension(file.originalname, file.mimetype);
    if (!ext) {
      return cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Only PDF, DOCX, and TXT files with matching MIME types are allowed.'
        )
      );
    }

    try {
      const safeName = generateSafeStagingFilename(ext);
      return cb(null, safeName);
    } catch (err) {
      return cb(err);
    }
  },
});

const maxFileSizeBytes = Math.floor(env.MAX_UPLOAD_SIZE_MB * 1024 * 1024);

const uploadSingle = multer({
  storage,
  limits: {
    fileSize: maxFileSizeBytes,
    files: 1,
  },
  fileFilter(_req, file, cb) {
    const ext = getAllowedExtension(file.originalname, file.mimetype);
    if (!ext) {
      return cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Only PDF, DOCX, and TXT files with matching MIME types are allowed.'
        )
      );
    }
    return cb(null, true);
  },
}).single('file');

/**
 * Express middleware handling single-file multipart document uploads into `server/uploads/`.
 * Enforces size, extension, MIME type, non-empty size, file signature, and automatic cleanup.
 */
function uploadDocumentFile(req, res, next) {
  uploadSingle(req, res, async (multerErr) => {
    if (multerErr) {
      if (req.file && req.file.path) {
        await cleanupTempFile(req.file.path).catch(() => {});
      }
      return next(multerErr);
    }

    if (!req.file) {
      return next(new AppError(400, 'FILE_REQUIRED', 'A document file is required.'));
    }

    const stagedPath = req.file.path;
    const ext = getAllowedExtension(req.file.originalname, req.file.mimetype);

    if (!ext) {
      await cleanupTempFile(stagedPath).catch(() => {});
      return next(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Only PDF, DOCX, and TXT files with matching MIME types are allowed.'
        )
      );
    }

    if (!Number.isFinite(req.file.size) || req.file.size <= 0) {
      await cleanupTempFile(stagedPath).catch(() => {});
      return next(new AppError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty.'));
    }

    try {
      const buffer = await readBufferForSignatureCheck(stagedPath, ext);
      if (!buffer || !hasValidFileSignature(buffer, ext)) {
        await cleanupTempFile(stagedPath).catch(() => {});
        return next(
          new AppError(
            400,
            'INVALID_FILE_SIGNATURE',
            'Uploaded file content does not match its declared file type.'
          )
        );
      }

      req.file.extension = ext;
      req.file.sanitizedDocumentName = sanitizeDocumentName(req.file.originalname);

      const ensureCleanedOnResponseEnd = () => {
        cleanupTempFile(stagedPath).catch(() => {});
      };
      res.once('finish', ensureCleanedOnResponseEnd);
      res.once('close', ensureCleanedOnResponseEnd);

      return next();
    } catch (err) {
      await cleanupTempFile(stagedPath).catch(() => {});
      return next(err);
    }
  });
}

module.exports = {
  uploadDocumentFile,
  cleanupTempFile,
  resolveUploadDir,
  ensureUploadDirExists,
};
