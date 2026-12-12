'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isStrictlyInsideDir, resolveUploadDir } = require('./validators');

/**
 * Checks whether a file path is owned by the temporary upload staging directory
 * so persistent files or test fixtures outside uploadDir are never deleted.
 *
 * @param {string} filePath
 * @param {string} [uploadDir]
 * @returns {Promise<{ owned: boolean, resolvedPath: string | null }>}
 */
async function verifyOwnedTempFile(filePath, uploadDir) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    return { owned: false, resolvedPath: null };
  }

  let resolvedDir;
  try {
    resolvedDir = resolveUploadDir(uploadDir);
  } catch {
    return { owned: false, resolvedPath: null };
  }

  const resolvedTarget = path.resolve(filePath);
  if (!isStrictlyInsideDir(resolvedDir, resolvedTarget)) {
    return { owned: false, resolvedPath: null };
  }

  if (path.basename(resolvedTarget) === '.gitkeep') {
    return { owned: false, resolvedPath: null };
  }

  try {
    const linkStats = await fs.lstat(resolvedTarget);
    if (linkStats.isDirectory()) {
      return { owned: false, resolvedPath: null };
    }

    // If a symlink is inside uploadDir, check that its parent directory inside uploadDir is safe;
    // unlinking the symlink itself removes only the staged entry without touching the external target.
    const realDir = await fs.realpath(resolvedDir);
    const parentReal = await fs.realpath(path.dirname(resolvedTarget));
    const isSameRootDir = path.relative(realDir, parentReal) === '';
    if (!isSameRootDir && !isStrictlyInsideDir(realDir, parentReal)) {
      return { owned: false, resolvedPath: null };
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { owned: true, resolvedPath: resolvedTarget };
    }
    return { owned: false, resolvedPath: null };
  }

  return { owned: true, resolvedPath: resolvedTarget };
}

/**
 * Safely deletes a temporary staged file inside uploadDir.
 * Never throws on ENOENT and never deletes files outside uploadDir.
 *
 * @param {string} filePath
 * @param {string} [uploadDir]
 * @returns {Promise<{ deleted: boolean, reason: string }>}
 */
async function cleanupTempFile(filePath, uploadDir) {
  const { owned, resolvedPath } = await verifyOwnedTempFile(filePath, uploadDir);
  if (!owned || !resolvedPath) {
    return { deleted: false, reason: 'NOT_OWNED' };
  }

  try {
    await fs.unlink(resolvedPath);
    return { deleted: true, reason: 'DELETED' };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { deleted: false, reason: 'ALREADY_ABSENT' };
    }
    // Intentionally avoid logging raw paths or file contents.
    return { deleted: false, reason: err?.code || 'UNLINK_FAILED' };
  }
}

module.exports = {
  verifyOwnedTempFile,
  cleanupTempFile
};
