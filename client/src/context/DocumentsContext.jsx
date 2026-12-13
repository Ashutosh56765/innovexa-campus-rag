import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createDemoPreviewDocument,
  getDemoDocumentsPreview,
} from '../services/demoDocumentsService';
import {
  deleteDocumentById,
  fetchDocuments,
  uploadDocumentFile,
  uploadDocumentFiles,
} from '../services/documentService';
import {
  getFileTypeLabel,
  sanitizeDisplayFilename,
  validateDocumentBatch,
  validateDocumentFile,
} from '../utils/documentValidation';
import { DocumentsContext } from './documentsContextInstance';

function delayWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }

    const timerId = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, ms);

    function handleAbort() {
      clearTimeout(timerId);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

function createTempDocumentId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `temp-upload-${crypto.randomUUID()}`;
  }
  return `temp-upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function resolveDocumentLibrary({ documentType, category, page, limit, signal } = {}) {
  try {
    const result = await fetchDocuments({ documentType, category, page, limit, signal });
    return {
      aborted: false,
      isDemoMode: false,
      documents: result.documents,
      pagination: result.pagination || null,
      errorMessage: '',
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { aborted: true };
    }

    if (error?.isNetworkError) {
      try {
        const demoResult = await getDemoDocumentsPreview({ signal });
        return {
          aborted: false,
          isDemoMode: true,
          documents: demoResult.documents,
          pagination: null,
          errorMessage: '',
        };
      } catch (demoErr) {
        if (demoErr?.name === 'AbortError') {
          return { aborted: true };
        }
        return {
          aborted: false,
          isDemoMode: true,
          documents: [],
          pagination: null,
          errorMessage: '',
        };
      }
    }

    return {
      aborted: false,
      isDemoMode: false,
      documents: null,
      pagination: null,
      errorMessage: error?.message || 'Failed to load documents from the server.',
    };
  }
}

/**
 * Provides shared document library state and upload/delete operations across
 * Helpdesk Chat and the Documents Management page.
 */
export function DocumentsProvider({ user, children }) {
  const [documents, setDocuments] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [deletingIds, setDeletingIds] = useState([]);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [activeQuery, setActiveQuery] = useState({
    documentType: 'all',
    category: 'all',
    page: 1,
    limit: 100,
  });
  const fetchAbortRef = useRef(null);
  const isUploadingRef = useRef(false);
  const failedRetryFilesRef = useRef(new Map());
  const canUploadOfficial = user?.role === 'staff' || user?.role === 'admin';

  const applyLibraryResult = useCallback((result) => {
    if (!result || result.aborted) {
      return;
    }

    setIsDemoMode(Boolean(result.isDemoMode));
    setPagination(result.pagination || null);
    if (result.isDemoMode && Array.isArray(result.documents)) {
      setDocuments((prev) => {
        const localDemoPersonal = prev.filter(
          (item) => item.isDemoPreview && item.documentType === 'personal'
        );
        return [...localDemoPersonal, ...result.documents];
      });
    } else if (Array.isArray(result.documents)) {
      setDocuments(result.documents);
      setFeedback((prev) => (prev?.type === 'error' ? null : prev));
    }

    if (result.errorMessage) {
      setFeedback({ type: 'error', message: result.errorMessage });
    }
    setIsLoading(false);
  }, []);

  const loadDocuments = useCallback(
    async ({ documentType = 'all', category = 'all', page = 1, limit = 20 } = {}) => {
      setActiveQuery({ documentType, category, page, limit });
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      setIsLoading(true);

      const result = await resolveDocumentLibrary({
        documentType,
        category,
        page,
        limit,
        signal: controller.signal,
      });
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      applyLibraryResult(result);
    },
    [applyLibraryResult]
  );

  useEffect(() => {
    const initialQuery = { documentType: 'all', category: 'all', page: 1, limit: 100 };
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    resolveDocumentLibrary({ ...initialQuery, signal: controller.signal }).then((result) => {
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      applyLibraryResult(result);
    });

    return () => {
      controller.abort();
    };
  }, [applyLibraryResult, user?.id]);

  const clearFeedback = useCallback(() => {
    setFeedback(null);
  }, []);

  const waitForDocumentIndexed = useCallback(async (uploadedDoc, { signal } = {}) => {
    if (!uploadedDoc?.documentId || uploadedDoc.status !== 'processing') {
      return uploadedDoc;
    }

    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      await delayWithSignal(1200, signal);
      const result = await fetchDocuments({
        documentType: uploadedDoc.documentType || 'personal',
        limit: 100,
        signal,
      });
      const latest = result.documents.find(
        (item) => item.documentId === uploadedDoc.documentId
      );

      if (latest) {
        setDocuments((prev) =>
          prev.map((item) => (item.documentId === latest.documentId ? latest : item))
        );

        if (latest.status === 'indexed') {
          return latest;
        }
        if (latest.status === 'failed') {
          throw new Error(
            latest.errorMessage || `"${latest.documentName}" failed document processing.`
          );
        }
      }
    }

    throw new Error(
      `"${uploadedDoc.documentName}" is still processing. Please retry your question once it shows Indexed in Documents.`
    );
  }, []);

  const uploadSingleDocument = useCallback(
    async (
      file,
      { documentType = 'personal', category = 'other', title, suppressFeedback = false, signal } = {}
    ) => {
      const validation = validateDocumentFile(file);
      if (!validation.isValid) {
        if (!suppressFeedback) {
          setFeedback({ type: 'error', message: validation.error });
        }
        return { ok: false, isDemo: false, error: validation.error, document: null };
      }

      const resolvedDocType =
        canUploadOfficial && documentType === 'official' ? 'official' : 'personal';
      const tempId = createTempDocumentId();
      const safeName = sanitizeDisplayFilename(file.name);
      const pendingDoc = {
        documentId: tempId,
        documentName: safeName,
        title: title?.trim() || safeName,
        documentType: resolvedDocType,
        category: category && category !== 'all' ? category : 'other',
        mimeType: file.type || '',
        fileTypeLabel: getFileTypeLabel(safeName, file.type),
        fileSizeBytes: file.size,
        pageCount: null,
        chunkCount: null,
        status: 'uploading',
        uploadedAt: new Date().toISOString(),
        isDemo: false,
        isDemoPreview: false,
      };

      setDocuments((prev) => [pendingDoc, ...prev]);

      try {
        const uploadedDoc = await uploadDocumentFile({
          file,
          documentType: resolvedDocType,
          category,
          title,
          signal,
        });

        setIsDemoMode(false);
        setDocuments((prev) =>
          prev.map((item) => (item.documentId === tempId ? uploadedDoc : item))
        );

        if (!suppressFeedback) {
          setFeedback({
            type: 'success',
            message:
              uploadedDoc.status === 'indexed'
                ? `"${uploadedDoc.documentName}" was uploaded and indexed for Q&A.`
                : `"${uploadedDoc.documentName}" was uploaded and is currently processing.`,
          });
        }

        return { ok: true, isDemo: false, error: '', document: uploadedDoc };
      } catch (error) {
        if (error?.name === 'AbortError') {
          setDocuments((prev) => prev.filter((item) => item.documentId !== tempId));
          throw error;
        }

        if (error?.isNetworkError) {
          setIsDemoMode(true);
          const previewDoc = createDemoPreviewDocument({ file, category });
          setDocuments((prev) =>
            prev.map((item) => (item.documentId === tempId ? previewDoc : item))
          );

          const demoMessage =
            `Demo Mode: Backend /api/documents is unavailable. "${safeName}" is shown as a local preview only and was NOT uploaded or indexed.`;

          if (!suppressFeedback) {
            setFeedback({ type: 'warning', message: demoMessage });
          }

          return {
            ok: false,
            isDemo: true,
            error: demoMessage,
            document: previewDoc,
          };
        }

        const errMessage = error?.message || `Failed to upload "${safeName}".`;
        failedRetryFilesRef.current.set(tempId, {
          file,
          documentType: resolvedDocType,
          category,
          title,
        });
        setDocuments((prev) =>
          prev.map((item) =>
            item.documentId === tempId
              ? { ...item, status: 'failed', canRetry: true, errorMessage: errMessage }
              : item
          )
        );

        if (!suppressFeedback) {
          setFeedback({ type: 'error', message: errMessage });
        }

        return { ok: false, isDemo: false, error: errMessage, document: null };
      }
    },
    [canUploadOfficial]
  );

  const uploadDocumentsSequentially = useCallback(
    async (fileList, { documentType = 'personal', category = 'other' } = {}) => {
      if (isUploadingRef.current) {
        return { uploadedCount: 0, demoCount: 0, errors: ['An upload batch is already in progress.'] };
      }

      const {
        validFiles,
        rejectedFiles = [],
        errors: validationErrors,
        exceedsMaxFiles,
      } = validateDocumentBatch(fileList);

      if (exceedsMaxFiles) {
        const message =
          validationErrors[0] || 'You can upload a maximum of 10 files per upload.';
        setFeedback({ type: 'error', message });
        return { uploadedCount: 0, demoCount: 0, errors: validationErrors };
      }

      if (validFiles.length === 0) {
        const message =
          validationErrors[0] || 'Please select at least one valid PDF, DOCX, or TXT file.';
        setFeedback({ type: 'error', message });
        return { uploadedCount: 0, demoCount: 0, errors: validationErrors };
      }

      const resolvedDocType =
        canUploadOfficial && documentType === 'official' ? 'official' : 'personal';
      const normalizedCategory = category && category !== 'all' ? category : 'other';

      if (validFiles.length === 1 && rejectedFiles.length === 0) {
        isUploadingRef.current = true;
        setIsUploading(true);
        setUploadProgress({
          current: 1,
          total: 1,
          fileName: sanitizeDisplayFilename(validFiles[0].name),
        });

        try {
          const result = await uploadSingleDocument(validFiles[0], {
            documentType: resolvedDocType,
            category: normalizedCategory,
            suppressFeedback: true,
          });

          if (result.ok) {
            setFeedback({
              type: 'success',
              message:
                result.document?.status === 'indexed'
                  ? '1 document uploaded and indexed for AI Q&A.'
                  : '1 document uploaded and queued for indexing.',
            });
            return { uploadedCount: 1, demoCount: 0, errors: [] };
          }
          if (result.isDemo) {
            setFeedback({
              type: 'warning',
              message: `Demo Mode: Backend /api/documents is unavailable. 1 file added as local preview only and was NOT uploaded or indexed.`,
            });
            return { uploadedCount: 0, demoCount: 1, errors: [] };
          }
          const errMsg = result.error || 'Failed to upload document.';
          setFeedback({ type: 'error', message: errMsg });
          return { uploadedCount: 0, demoCount: 0, errors: [errMsg] };
        } finally {
          isUploadingRef.current = false;
          setIsUploading(false);
          setUploadProgress(null);
        }
      }

      isUploadingRef.current = true;
      setIsUploading(true);

      const pendingEntries = validFiles.map((file) => {
        const safeName = sanitizeDisplayFilename(file.name);
        return {
          tempId: createTempDocumentId(),
          file,
          row: {
            documentId: '',
            documentName: safeName,
            title: safeName,
            documentType: resolvedDocType,
            category: normalizedCategory,
            mimeType: file.type || '',
            fileTypeLabel: getFileTypeLabel(safeName, file.type),
            fileSizeBytes: file.size,
            pageCount: null,
            chunkCount: null,
            status: 'uploading',
            uploadedAt: new Date().toISOString(),
            isDemo: false,
            isDemoPreview: false,
          },
        };
      });
      for (const entry of pendingEntries) {
        entry.row.documentId = entry.tempId;
      }

      const rejectedRows = rejectedFiles.map((rej) => ({
        documentId: createTempDocumentId(),
        documentName: rej.fileName,
        title: rej.fileName,
        documentType: resolvedDocType,
        category: normalizedCategory,
        mimeType: rej.file?.type || '',
        fileTypeLabel: getFileTypeLabel(rej.fileName, rej.file?.type),
        fileSizeBytes: rej.file?.size ?? null,
        pageCount: null,
        chunkCount: null,
        status: 'failed',
        errorMessage: rej.error,
        uploadedAt: new Date().toISOString(),
        isDemo: false,
        isDemoPreview: false,
      }));

      setDocuments((prev) => [
        ...pendingEntries.map((e) => e.row),
        ...rejectedRows,
        ...prev,
      ]);

      setUploadProgress({
        current: validFiles.length,
        total: validFiles.length,
        fileName: `${validFiles.length} document(s)`,
      });

      let uploadedCount = 0;
      let indexedCount = 0;
      let demoCount = 0;
      const runtimeErrors = [...validationErrors];

      try {
        const batchResponse = await uploadDocumentFiles({
          files: validFiles,
          documentType: resolvedDocType,
          category: normalizedCategory,
        });

        setIsDemoMode(false);
        const replacementByTempId = new Map();

          pendingEntries.forEach((entry, idx) => {
            const itemResult = batchResponse.results?.[idx];
            if (itemResult?.document) {
              uploadedCount += 1;
              if (itemResult.document.status === 'indexed') {
                indexedCount += 1;
              }
              failedRetryFilesRef.current.delete(entry.tempId);
              replacementByTempId.set(entry.tempId, itemResult.document);
            } else {
              const perFileError =
                itemResult?.error?.message || `Failed to upload "${entry.row.documentName}".`;
              runtimeErrors.push(perFileError);
              failedRetryFilesRef.current.set(entry.tempId, {
                file: entry.file,
                documentType: resolvedDocType,
                category: normalizedCategory,
              });
              replacementByTempId.set(entry.tempId, {
                ...entry.row,
                status: 'failed',
                canRetry: true,
                errorMessage: perFileError,
              });
            }
          });

        setDocuments((prev) =>
          prev.map((item) => replacementByTempId.get(item.documentId) || item)
        );
      } catch (error) {
        if (error?.isNetworkError) {
          setIsDemoMode(true);
          const demoByTempId = new Map();
          for (const entry of pendingEntries) {
            demoCount += 1;
            demoByTempId.set(
              entry.tempId,
              createDemoPreviewDocument({ file: entry.file, category: normalizedCategory })
            );
          }
          setDocuments((prev) =>
            prev.map((item) => demoByTempId.get(item.documentId) || item)
          );
        } else {
          const serverResults = Array.isArray(error?.details?.results)
            ? error.details.results
            : null;
          const failedByTempId = new Map();

          pendingEntries.forEach((entry, idx) => {
            const perFileMsg =
              serverResults?.[idx]?.error?.message ||
              error?.message ||
              `Failed to upload "${entry.row.documentName}".`;
            runtimeErrors.push(perFileMsg);
            failedRetryFilesRef.current.set(entry.tempId, {
              file: entry.file,
              documentType: resolvedDocType,
              category: normalizedCategory,
            });
            failedByTempId.set(entry.tempId, {
              ...entry.row,
              status: 'failed',
              canRetry: true,
              errorMessage: perFileMsg,
            });
          });

          setDocuments((prev) =>
            prev.map((item) => failedByTempId.get(item.documentId) || item)
          );
        }
      } finally {
        isUploadingRef.current = false;
        setIsUploading(false);
        setUploadProgress(null);
      }

      if (demoCount > 0 && uploadedCount === 0) {
        const validationNote =
          validationErrors.length > 0 ? ` (${validationErrors.join(' ')})` : '';
        setFeedback({
          type: 'warning',
          message: `Demo Mode: Backend /api/documents is unavailable. ${demoCount} file(s) added as local previews only and were NOT uploaded or indexed.${validationNote}`,
        });
      } else if (runtimeErrors.length > 0 && uploadedCount > 0) {
        setFeedback({
          type: 'warning',
          message: `Uploaded ${uploadedCount} file(s), but ${runtimeErrors.length} failed: ${runtimeErrors[0]}`,
        });
      } else if (runtimeErrors.length > 0) {
        setFeedback({
          type: 'error',
          message: runtimeErrors[0],
        });
      } else if (uploadedCount > 0) {
        const allIndexed = indexedCount === uploadedCount;
        setFeedback({
          type: 'success',
          message: allIndexed
            ? `${uploadedCount} documents uploaded and indexed for AI Q&A.`
            : `${uploadedCount} documents uploaded (${indexedCount} indexed).`,
        });
      }

      return { uploadedCount, demoCount, errors: runtimeErrors };
    },
    [canUploadOfficial, uploadSingleDocument]
  );

  const removeDocument = useCallback(async (doc) => {
    if (!doc?.documentId) {
      return false;
    }

    if (doc.isDemoPreview) {
      if (doc.documentType === 'official') {
        setFeedback({
          type: 'warning',
          message: 'Sample official documents in Demo Mode preview cannot be deleted.',
        });
        return false;
      }

      setDocuments((prev) => prev.filter((item) => item.documentId !== doc.documentId));
      setFeedback({
        type: 'info',
        message: `Removed local Demo Mode preview "${doc.documentName}".`,
      });
      return true;
    }

    if (doc.status === 'failed') {
      failedRetryFilesRef.current.delete(doc.documentId);
      setDocuments((prev) => prev.filter((item) => item.documentId !== doc.documentId));
      return true;
    }

    setDeletingIds((prev) =>
      prev.includes(doc.documentId) ? prev : [...prev, doc.documentId]
    );

    try {
      await deleteDocumentById(doc.documentId);
      setDocuments((prev) => prev.filter((item) => item.documentId !== doc.documentId));
      setFeedback({
        type: 'success',
        message: `Deleted "${doc.documentName}" and removed its indexed chunks.`,
      });
      return true;
    } catch (error) {
      if (error?.isNetworkError) {
        setIsDemoMode(true);
      }
      setFeedback({
        type: 'error',
        message: error?.message || `Unable to delete "${doc.documentName}".`,
      });
      return false;
    } finally {
      setDeletingIds((prev) => prev.filter((id) => id !== doc.documentId));
    }
  }, []);

  const retryDocument = useCallback(async (doc) => {
    const retryEntry = doc?.documentId ? failedRetryFilesRef.current.get(doc.documentId) : null;
    if (!retryEntry || isUploadingRef.current) {
      return false;
    }

    isUploadingRef.current = true;
    setIsUploading(true);
    setDocuments((prev) =>
      prev.map((item) =>
        item.documentId === doc.documentId
          ? { ...item, status: 'uploading', errorMessage: '' }
          : item
      )
    );

    try {
      const uploadedDoc = await uploadDocumentFile({
        file: retryEntry.file,
        documentType: retryEntry.documentType,
        category: retryEntry.category,
        title: retryEntry.title,
      });

      failedRetryFilesRef.current.delete(doc.documentId);
      setIsDemoMode(false);
      setDocuments((prev) =>
        prev.map((item) => (item.documentId === doc.documentId ? uploadedDoc : item))
      );
      setFeedback({
        type: 'success',
        message:
          uploadedDoc.status === 'indexed'
            ? `"${uploadedDoc.documentName}" was uploaded and indexed for Q&A.`
            : `"${uploadedDoc.documentName}" was uploaded and is currently processing.`,
      });
      return true;
    } catch (error) {
      const errMessage = error?.message || `Retry failed for "${doc.documentName}".`;
      setDocuments((prev) =>
        prev.map((item) =>
          item.documentId === doc.documentId
            ? { ...item, status: 'failed', canRetry: true, errorMessage: errMessage }
            : item
        )
      );
      setFeedback({ type: 'error', message: errMessage });
      return false;
    } finally {
      isUploadingRef.current = false;
      setIsUploading(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      documents,
      pagination,
      activeQuery,
      userRole: user?.role || 'student',
      canUploadOfficial,
      isLoading,
      isUploading,
      uploadProgress,
      deletingIds,
      isDemoMode,
      feedback,
      loadDocuments,
      clearFeedback,
      uploadSingleDocument,
      waitForDocumentIndexed,
      uploadDocumentsSequentially,
      retryDocument,
      removeDocument,
    }),
    [
      documents,
      pagination,
      activeQuery,
      user?.role,
      canUploadOfficial,
      isLoading,
      isUploading,
      uploadProgress,
      deletingIds,
      isDemoMode,
      feedback,
      loadDocuments,
      clearFeedback,
      uploadSingleDocument,
      waitForDocumentIndexed,
      uploadDocumentsSequentially,
      retryDocument,
      removeDocument,
    ]
  );

  return <DocumentsContext.Provider value={value}>{children}</DocumentsContext.Provider>;
}
