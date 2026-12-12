import { getFileTypeLabel, sanitizeDisplayFilename } from '../utils/documentValidation';

const DEMO_LATENCY_MS = 450;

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

const DEMO_OFFICIAL_DOCUMENTS = [
  {
    documentId: 'demo-official-handbook-2026',
    documentName: 'Campus_Student_Handbook_2026.pdf',
    title: 'Campus Student Handbook 2026',
    documentType: 'official',
    category: 'handbook',
    mimeType: 'application/pdf',
    fileTypeLabel: 'PDF',
    fileSizeBytes: 2457600,
    pageCount: 48,
    chunkCount: null,
    status: 'demo_preview',
    uploadedAt: '2026-08-01T09:00:00.000Z',
    isDemo: true,
    isDemoPreview: true,
  },
  {
    documentId: 'demo-official-exam-schedule-2026',
    documentName: 'Exam_Schedule_Circular_2026.pdf',
    title: 'Semester Examination Schedule',
    documentType: 'official',
    category: 'exam_schedule',
    mimeType: 'application/pdf',
    fileTypeLabel: 'PDF',
    fileSizeBytes: 614400,
    pageCount: 6,
    chunkCount: null,
    status: 'demo_preview',
    uploadedAt: '2026-09-10T10:30:00.000Z',
    isDemo: true,
    isDemoPreview: true,
  },
];

/**
 * Returns clearly labeled static sample official documents when the backend is unavailable.
 * Never claims live MongoDB Atlas persistence or vector indexing.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function getDemoDocumentsPreview({ signal } = {}) {
  await delayWithSignal(DEMO_LATENCY_MS, signal);
  return {
    documents: DEMO_OFFICIAL_DOCUMENTS.map((doc) => ({ ...doc })),
    pagination: null,
  };
}

/**
 * Builds a local-only Demo Mode preview item after a network failure to `/api/documents`.
 * Explicitly marks `status: 'demo_preview'` so the UI never claims the file was uploaded or indexed.
 * @param {{ file: File, category?: string }} params
 */
export function createDemoPreviewDocument({ file, category = 'other' }) {
  const safeName = sanitizeDisplayFilename(file.name);
  const randomSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    documentId: `demo-local-${randomSuffix}`,
    documentName: safeName,
    title: safeName,
    documentType: 'personal',
    category: category && category !== 'all' ? category : 'other',
    mimeType: file.type || '',
    fileTypeLabel: getFileTypeLabel(safeName, file.type),
    fileSizeBytes: file.size,
    pageCount: null,
    chunkCount: null,
    status: 'demo_preview',
    uploadedAt: new Date().toISOString(),
    isDemo: true,
    isDemoPreview: true,
  };
}
