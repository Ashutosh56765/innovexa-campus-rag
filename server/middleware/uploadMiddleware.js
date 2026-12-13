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
const MAX_UPLOAD_FILES = 10;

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

function collectRequestStagedFiles(req) {
  const list = [];
  if (req.file) {
    list.push(req.file);
  }
  if (req.files && typeof req.files === 'object') {
    for (const group of Object.values(req.files)) {
      if (Array.isArray(group)) {
        list.push(...group);
      }
    }
  }
  return list;
}

async function cleanupStagedFiles(files) {
  const paths = Array.from(
    new Set(
      (files || [])
        .map((item) => item?.path)
        .filter((p) => typeof p === 'string' && p.trim().length > 0)
    )
  );
  await Promise.allSettled(paths.map((filePath) => cleanupTempFile(filePath)));
}

const uploadFields = multer({
  storage,
  limits: {
    fileSize: maxFileSizeBytes,
    files: MAX_UPLOAD_FILES,
  },
  fileFilter(req, file, cb) {
    const order = Number.isInteger(req._uploadOrderCounter) ? req._uploadOrderCounter : 0;
    req._uploadOrderCounter = order + 1;
    file._uploadOrder = order;

    if (req._uploadOrderCounter > MAX_UPLOAD_FILES) {
      return cb(
        new AppError(
          400,
          'TOO_MANY_FILES',
          `A maximum of ${MAX_UPLOAD_FILES} files can be uploaded at once.`
        )
      );
    }

    const ext = getAllowedExtension(file.originalname, file.mimetype);
    if (!ext) {
      if (file.fieldname === 'files') {
        if (!Array.isArray(req.rejectedUploadFiles)) {
          req.rejectedUploadFiles = [];
        }
        req.rejectedUploadFiles.push({
          _uploadOrder: order,
          originalname: file.originalname,
          mimetype: file.mimetype,
          validationError: {
            statusCode: 400,
            code: 'INVALID_FILE_TYPE',
            message: 'Only PDF, DOCX, and TXT files with matching MIME types are allowed.',
          },
        });
        return cb(null, false);
      }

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
}).fields([
  { name: 'file', maxCount: MAX_UPLOAD_FILES },
  { name: 'files', maxCount: MAX_UPLOAD_FILES },
]);

async function validateStagedUploadItem(file) {
  const stagedPath = file.path;
  const ext = getAllowedExtension(file.originalname, file.mimetype);

  if (!ext) {
    await cleanupTempFile(stagedPath).catch(() => {});
    return {
      ok: false,
      error: new AppError(
        400,
        'INVALID_FILE_TYPE',
        'Only PDF, DOCX, and TXT files with matching MIME types are allowed.'
      ),
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    await cleanupTempFile(stagedPath).catch(() => {});
    return {
      ok: false,
      error: new AppError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty.'),
    };
  }

  const buffer = await readBufferForSignatureCheck(stagedPath, ext);
  if (!buffer || !hasValidFileSignature(buffer, ext)) {
    await cleanupTempFile(stagedPath).catch(() => {});
    return {
      ok: false,
      error: new AppError(
        400,
        'INVALID_FILE_SIGNATURE',
        'Uploaded file content does not match its declared file type.'
      ),
    };
  }

  file.extension = ext;
  file.sanitizedDocumentName = sanitizeDocumentName(file.originalname);
  return { ok: true };
}

/**
 * Express middleware handling single-file (`file`) and multi-file (`files`, up to 10)
 * multipart document uploads into `server/uploads/`.
 * Enforces count, size, extension, MIME type, non-empty size, file signature, and automatic cleanup.
 */
function uploadDocumentFile(req, res, next) {
  uploadFields(req, res, async (multerErr) => {
    const stagedFiles = collectRequestStagedFiles(req);
    const rejectedFiles = Array.isArray(req.rejectedUploadFiles)
      ? req.rejectedUploadFiles
      : [];

    if (multerErr) {
      await cleanupStagedFiles(stagedFiles);
      return next(multerErr);
    }

    const totalFiles = stagedFiles.length + rejectedFiles.length;
    if (totalFiles === 0) {
      return next(new AppError(400, 'FILE_REQUIRED', 'A document file is required.'));
    }

    if (totalFiles > MAX_UPLOAD_FILES) {
      await cleanupStagedFiles(stagedFiles);
      return next(
        new AppError(
          400,
          'TOO_MANY_FILES',
          `A maximum of ${MAX_UPLOAD_FILES} files can be uploaded at once.`
        )
      );
    }

    const usedBatchField = Boolean(req.files?.files && req.files.files.length > 0) || rejectedFiles.length > 0;
    const isBatchUpload = usedBatchField || totalFiles > 1;
    req.isBatchUpload = isBatchUpload;

    try {
      if (!isBatchUpload) {
        const singleFile = stagedFiles[0];
        const validation = await validateStagedUploadItem(singleFile);
        if (!validation.ok) {
          return next(validation.error);
        }

        req.file = singleFile;
        req.uploadedFiles = [singleFile];
      } else {
        const validatedItems = [];
        for (const staged of stagedFiles) {
          const validation = await validateStagedUploadItem(staged);
          if (validation.ok) {
            validatedItems.push(staged);
          } else {
            validatedItems.push({
              _uploadOrder: staged._uploadOrder ?? validatedItems.length,
              originalname: staged.originalname,
              mimetype: staged.mimetype,
              sanitizedDocumentName: sanitizeDocumentName(staged.originalname),
              validationError: {
                statusCode: validation.error.statusCode,
                code: validation.error.code,
                message: validation.error.message,
              },
            });
          }
        }

        const combined = [...validatedItems, ...rejectedFiles].sort(
          (a, b) => (a._uploadOrder ?? 0) - (b._uploadOrder ?? 0)
        );
        req.uploadedFiles = combined;
      }

      const ensureCleanedOnResponseEnd = () => {
        cleanupStagedFiles(stagedFiles).catch(() => {});
      };
      res.once('finish', ensureCleanedOnResponseEnd);
      res.once('close', ensureCleanedOnResponseEnd);

      return next();
    } catch (err) {
      await cleanupStagedFiles(stagedFiles);
      return next(err);
    }
  });
}

module.exports = {
  MAX_UPLOAD_FILES,
  uploadDocumentFile,
  cleanupTempFile,
  resolveUploadDir,
  ensureUploadDirExists,
};
