import { useContext } from 'react';
import { DocumentsContext } from '../context/documentsContextInstance';

/**
 * Accesses the shared DocumentsContext for uploading, listing, and deleting documents.
 */
export function useDocuments() {
  const context = useContext(DocumentsContext);
  if (!context) {
    throw new Error('useDocuments must be used inside a DocumentsProvider.');
  }
  return context;
}
