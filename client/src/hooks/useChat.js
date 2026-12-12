import { useCallback, useEffect, useRef, useState } from 'react';
import { sendChatQuestion } from '../services/chatService';
import { getDemoChatResponse } from '../services/demoChatService';
import { createMessageId, validateChatQuestion } from '../utils/chatHelpers';
import {
  formatFileSize,
  getFileTypeLabel,
  sanitizeDisplayFilename,
  validateDocumentFile,
} from '../utils/documentValidation';
import { useDocuments } from './useDocuments';

const INITIAL_FILTERS = {
  documentType: 'all',
  category: 'all',
};

/**
 * Manages Helpdesk Chat state, single-file attachment validation/upload,
 * duplicate-submission prevention, backend API calls, and clearly labeled Demo Mode.
 */
export function useChat() {
  const { uploadSingleDocument, waitForDocumentIndexed } = useDocuments();
  const [messages, setMessages] = useState([]);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [attachedFile, setAttachedFile] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [validationError, setValidationError] = useState('');
  const abortControllerRef = useRef(null);
  const isPendingRef = useRef(false);

  const abortActiveRequest = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      abortActiveRequest();
      isPendingRef.current = false;
    };
  }, [abortActiveRequest]);

  const selectAttachment = useCallback((fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) {
      return false;
    }

    if (files.length > 1) {
      setValidationError('Only one document can be attached per chat message.');
      return false;
    }

    const selectedFile = files[0];
    const validation = validateDocumentFile(selectedFile);
    if (!validation.isValid) {
      setValidationError(validation.error);
      return false;
    }

    setAttachedFile(selectedFile);
    setValidationError('');
    return true;
  }, []);

  const removeAttachment = useCallback(() => {
    setAttachedFile(null);
    setValidationError('');
  }, []);

  const updateMessageAttachmentStatus = useCallback((messageId, nextAttachmentFields) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId && msg.attachment
          ? {
              ...msg,
              attachment: {
                ...msg.attachment,
                ...nextAttachmentFields,
              },
            }
          : msg
      )
    );
  }, []);

  const submitQuestion = useCallback(
    async (rawQuestion, { onAccepted } = {}) => {
      if (isPendingRef.current) {
        return false;
      }

      const { isValid, cleaned, error } = validateChatQuestion(rawQuestion);
      if (!isValid) {
        setValidationError(error);
        return false;
      }

      const fileToSend = attachedFile;
      if (fileToSend) {
        const fileCheck = validateDocumentFile(fileToSend);
        if (!fileCheck.isValid) {
          setValidationError(fileCheck.error);
          return false;
        }
      }

      isPendingRef.current = true;
      setValidationError('');
      setAttachedFile(null);
      onAccepted?.();
      abortActiveRequest();

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const userMessageId = createMessageId('user');
      const safeFileName = fileToSend ? sanitizeDisplayFilename(fileToSend.name) : '';
      const userMessage = {
        id: userMessageId,
        role: 'user',
        content: cleaned,
        attachment: fileToSend
          ? {
              fileName: safeFileName,
              fileTypeLabel: getFileTypeLabel(safeFileName, fileToSend.type),
              fileSizeLabel: formatFileSize(fileToSend.size),
              status: 'uploading',
              documentId: null,
            }
          : null,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);

      try {
        let effectiveFilters = { ...filters };
        let demoAttachedFileName = '';

        if (fileToSend) {
          const uploadResult = await uploadSingleDocument(fileToSend, {
            category: filters.category !== 'all' ? filters.category : 'other',
            suppressFeedback: true,
            signal: controller.signal,
          });

          if (uploadResult.ok && uploadResult.document) {
            updateMessageAttachmentStatus(userMessageId, {
              status: uploadResult.document.status || 'indexed',
              documentId: uploadResult.document.documentId,
            });

            const readyDoc = await waitForDocumentIndexed(uploadResult.document, {
              signal: controller.signal,
            });

            updateMessageAttachmentStatus(userMessageId, {
              status: readyDoc.status || 'indexed',
              documentId: readyDoc.documentId,
            });

            effectiveFilters = {
              ...filters,
              documentType:
                filters.documentType === 'official' ? 'all' : filters.documentType,
              documentIds: [readyDoc.documentId],
            };
          } else if (uploadResult.isDemo) {
            updateMessageAttachmentStatus(userMessageId, {
              status: 'demo_preview',
            });
            demoAttachedFileName = safeFileName;
          } else {
            updateMessageAttachmentStatus(userMessageId, {
              status: 'failed',
            });
            throw new Error(
              uploadResult.error || `Unable to upload "${safeFileName}" before querying.`
            );
          }
        }

        let result;
        if (demoAttachedFileName) {
          setIsDemoMode(true);
          result = await getDemoChatResponse({
            question: cleaned,
            filters: effectiveFilters,
            attachedFileName: demoAttachedFileName,
            signal: controller.signal,
          });
        } else {
          try {
            result = await sendChatQuestion({
              question: cleaned,
              filters: effectiveFilters,
              signal: controller.signal,
            });
            setIsDemoMode(false);
          } catch (apiError) {
            if (apiError?.name === 'AbortError' || !apiError?.isNetworkError) {
              throw apiError;
            }

            setIsDemoMode(true);
            result = await getDemoChatResponse({
              question: cleaned,
              filters: effectiveFilters,
              signal: controller.signal,
            });
          }
        }

        const assistantMessage = {
          id: createMessageId('assistant'),
          role: 'assistant',
          content: result.answer,
          grounded: result.grounded,
          citations: result.citations,
          isDemo: Boolean(result.isDemo),
          demoNotice: result.demoNotice || '',
          isError: false,
          createdAt: new Date().toISOString(),
        };

        setMessages((prev) => [...prev, assistantMessage]);
        return true;
      } catch (err) {
        if (err?.name === 'AbortError') {
          return false;
        }

        const errorMessage = {
          id: createMessageId('assistant-err'),
          role: 'assistant',
          content:
            err?.message ||
            'Unable to retrieve a grounded response from the helpdesk API.',
          errorCode: err?.code || 'CHAT_REQUEST_FAILED',
          status: err?.status ?? 0,
          isNetworkError: Boolean(err?.isNetworkError),
          isServiceUnavailable: Boolean(err?.isServiceUnavailable || err?.status === 503),
          isError: true,
          retryQuestion: fileToSend ? '' : cleaned,
          citations: [],
          grounded: false,
          createdAt: new Date().toISOString(),
        };

        setMessages((prev) => [...prev, errorMessage]);
        return false;
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        isPendingRef.current = false;
        setIsLoading(false);
      }
    },
    [
      abortActiveRequest,
      attachedFile,
      filters,
      updateMessageAttachmentStatus,
      uploadSingleDocument,
      waitForDocumentIndexed,
    ]
  );

  const updateFilter = useCallback((field, value) => {
    setFilters((prev) => ({
      ...prev,
      [field]: value,
    }));
  }, []);

  const clearConversation = useCallback(() => {
    abortActiveRequest();
    isPendingRef.current = false;
    setIsLoading(false);
    setValidationError('');
    setAttachedFile(null);
    setMessages([]);
  }, [abortActiveRequest]);

  const clearValidationError = useCallback(() => {
    setValidationError('');
  }, []);

  return {
    messages,
    filters,
    attachedFile,
    isLoading,
    isDemoMode,
    validationError,
    selectAttachment,
    removeAttachment,
    submitQuestion,
    updateFilter,
    clearConversation,
    clearValidationError,
  };
}
