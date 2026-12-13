import { formatFileSize, getCategoryLabel } from '../../utils/documentValidation';
import Badge from '../common/Badge';
import Button from '../common/Button';
import { FileTextIcon, TrashIcon } from '../common/Icons';
import StatusBadge from '../common/StatusBadge';

function formatUploadDate(value) {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return '—';
  }
  return parsed.toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Reusable document row/card displaying file icon, name, type, size, date, status, and actions.
 */
export default function DocumentCard({
  doc,
  canDelete = false,
  isDeleting = false,
  isRetryingDisabled = false,
  onRetryDocument,
  onRequestDelete,
}) {
  const sizeLabel = formatFileSize(doc.fileSizeBytes);
  const categoryLabel = getCategoryLabel(doc.category);
  const uploadedDate = formatUploadDate(doc.uploadedAt);
  const isBusy = doc.status === 'uploading' || isDeleting;

  return (
    <li className="docs-item-row">
      <div className="docs-item-main">
        <div className="docs-item-icon" aria-hidden="true">
          <FileTextIcon />
        </div>

        <div className="docs-item-info">
          <div className="docs-item-title-row">
            <span className="docs-item-name" title={doc.documentName}>
              {doc.documentName}
            </span>
            <Badge variant="neutral">{doc.fileTypeLabel}</Badge>
            <StatusBadge status={doc.status} isDemoPreview={doc.isDemoPreview} />
          </div>

          <div className="docs-item-meta">
            <span>Size: {sizeLabel}</span>
            <span>Category: {categoryLabel}</span>
            <span>Uploaded: {uploadedDate}</span>
            {typeof doc.pageCount === 'number' && <span>Pages: {doc.pageCount}</span>}
            {typeof doc.chunkCount === 'number' && <span>Chunks: {doc.chunkCount}</span>}
          </div>

          {doc.errorMessage && (
            <p className="docs-item-error" role="alert">
              {doc.errorMessage}
            </p>
          )}
        </div>
      </div>

      {(canDelete && onRequestDelete) || (doc.status === 'failed' && doc.canRetry && onRetryDocument) ? (
        <div className="docs-item-actions">
          {doc.status === 'failed' && doc.canRetry && onRetryDocument && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onRetryDocument(doc)}
              disabled={isBusy || isRetryingDisabled}
              aria-label={`Retry uploading ${doc.documentName}`}
            >
              <span>Retry</span>
            </Button>
          )}
          {canDelete && onRequestDelete && (
            <Button
              variant="danger-outline"
              size="sm"
              onClick={() => onRequestDelete(doc)}
              disabled={isBusy}
              aria-label={isDeleting ? `Deleting ${doc.documentName}` : `Delete ${doc.documentName}`}
            >
              <TrashIcon />
              <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}
