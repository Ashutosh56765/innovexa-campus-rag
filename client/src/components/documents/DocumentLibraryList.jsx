import { useState } from 'react';
import Badge from '../common/Badge';
import Button from '../common/Button';
import Card from '../common/Card';
import EmptyState from '../common/EmptyState';
import { FileTextIcon } from '../common/Icons';
import LoadingSpinner from '../common/LoadingSpinner';
import Modal from '../common/Modal';
import DocumentCard from './DocumentCard';

/**
 * Displays the document library separated into Personal Study Uploads and
 * Official Campus Documents, with Modal confirmation before deletion and pagination.
 */
export default function DocumentLibraryList({
  documents,
  userRole,
  activeFilterTab,
  hasActiveFilters,
  onClearFilters,
  pagination,
  onPageChange,
  isLoading,
  isUploading = false,
  deletingIds,
  onRetryDocument,
  onDeleteDocument,
}) {
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState(null);

  const personalDocuments = documents.filter((doc) => doc.documentType === 'personal');
  const officialDocuments = documents.filter((doc) => doc.documentType === 'official');
  const canDeleteOfficial = userRole === 'admin' || userRole === 'staff';

  const showPersonalSection = activeFilterTab !== 'official';
  const showOfficialSection = activeFilterTab !== 'personal';

  const isDeletingPending = pendingDeleteDoc
    ? deletingIds.includes(pendingDeleteDoc.documentId)
    : false;

  const handleConfirmDelete = async () => {
    if (!pendingDeleteDoc) {
      return;
    }
    const targetDoc = pendingDeleteDoc;
    setPendingDeleteDoc(null);
    await onDeleteDocument(targetDoc);
  };

  if (isLoading && documents.length === 0) {
    return (
      <Card className="docs-loading-card">
        <LoadingSpinner size="lg" label="Loading campus and personal documents..." />
      </Card>
    );
  }

  const currentPage =
    typeof pagination?.page === 'number' && pagination.page > 0 ? pagination.page : 1;
  const totalPages =
    typeof pagination?.totalPages === 'number' && pagination.totalPages > 0
      ? pagination.totalPages
      : 1;

  return (
    <div className="docs-library-grid">
      {showPersonalSection && (
        <Card className="docs-library-card" aria-labelledby="personal-docs-heading">
          <div className="docs-library-card-header">
            <div>
              <h3 id="personal-docs-heading">Personal Study Uploads</h3>
              <p className="docs-library-card-desc">
                Private PDF, DOCX, and TXT files visible only to your student account.
              </p>
            </div>
            <Badge variant="primary">{personalDocuments.length}</Badge>
          </div>

          {personalDocuments.length === 0 ? (
            <EmptyState
              icon={FileTextIcon}
              title={
                hasActiveFilters
                  ? 'No personal documents match your filters'
                  : 'No personal documents yet'
              }
              description={
                hasActiveFilters
                  ? 'Try adjusting your search query, status tab, or category filter.'
                  : 'Upload PDF, DOCX, or TXT files above or attach a file directly in Helpdesk Chat.'
              }
              action={
                hasActiveFilters && (
                  <Button variant="secondary" size="sm" onClick={onClearFilters}>
                    Clear filters
                  </Button>
                )
              }
            />
          ) : (
            <ul className="docs-list">
              {personalDocuments.map((doc) => (
                <DocumentCard
                  key={doc.documentId}
                  doc={doc}
                  canDelete
                  isDeleting={deletingIds.includes(doc.documentId)}
                  isRetryingDisabled={isUploading}
                  onRetryDocument={onRetryDocument}
                  onRequestDelete={setPendingDeleteDoc}
                />
              ))}
            </ul>
          )}
        </Card>
      )}

      {showOfficialSection && (
        <Card className="docs-library-card" aria-labelledby="official-docs-heading">
          <div className="docs-library-card-header">
            <div>
              <h3 id="official-docs-heading">Official Campus Documents</h3>
              <p className="docs-library-card-desc">
                Shared handbooks, exam schedules, syllabi, and circulars published for campus-wide Q&amp;A.
              </p>
            </div>
            <Badge variant="neutral">{officialDocuments.length}</Badge>
          </div>

          {officialDocuments.length === 0 ? (
            <EmptyState
              icon={FileTextIcon}
              title={
                hasActiveFilters
                  ? 'No official documents match your filters'
                  : 'No official documents returned yet'
              }
              description={
                hasActiveFilters
                  ? 'Try adjusting your search query, status tab, or category filter.'
                  : 'Official institutional documents will appear here once published by campus staff.'
              }
              action={
                hasActiveFilters && (
                  <Button variant="secondary" size="sm" onClick={onClearFilters}>
                    Clear filters
                  </Button>
                )
              }
            />
          ) : (
            <ul className="docs-list">
              {officialDocuments.map((doc) => (
                <DocumentCard
                  key={doc.documentId}
                  doc={doc}
                  canDelete={canDeleteOfficial && !doc.isDemoPreview}
                  isDeleting={deletingIds.includes(doc.documentId)}
                  isRetryingDisabled={isUploading}
                  onRetryDocument={onRetryDocument}
                  onRequestDelete={setPendingDeleteDoc}
                />
              ))}
            </ul>
          )}
        </Card>
      )}

      {totalPages > 1 && onPageChange && (
        <nav className="docs-pagination" aria-label="Document library pagination">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(currentPage - 1)}
            disabled={isLoading || currentPage <= 1}
          >
            Previous
          </Button>
          <span className="docs-pagination-label">
            Page {currentPage} of {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(currentPage + 1)}
            disabled={isLoading || currentPage >= totalPages}
          >
            Next
          </Button>
        </nav>
      )}

      <Modal
        isOpen={Boolean(pendingDeleteDoc)}
        title="Delete Document"
        onClose={() => setPendingDeleteDoc(null)}
        closeDisabled={isDeletingPending}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPendingDeleteDoc(null)}
              disabled={isDeletingPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleConfirmDelete}
              disabled={isDeletingPending}
            >
              {isDeletingPending ? 'Deleting...' : 'Confirm Delete'}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          Are you sure you want to delete{' '}
          <strong>{pendingDeleteDoc?.documentName}</strong>?{' '}
          {pendingDeleteDoc?.isDemoPreview
            ? 'This removes the local Demo Mode preview item.'
            : 'This permanently removes the document and all associated indexed chunks.'}
        </p>
      </Modal>
    </div>
  );
}
