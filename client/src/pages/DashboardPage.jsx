import { useEffect } from 'react';
import Badge from '../components/common/Badge';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import EmptyState from '../components/common/EmptyState';
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  ClockIcon,
  FileTextIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  SparklesIcon,
  UploadCloudIcon,
} from '../components/common/Icons';
import LoadingSpinner from '../components/common/LoadingSpinner';
import PageHeader from '../components/common/PageHeader';
import StatusBadge from '../components/common/StatusBadge';
import { useDocuments } from '../hooks/useDocuments';
import { getCategoryLabel } from '../utils/documentValidation';

function formatShortDate(value) {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Main INNOVEXA SaaS Dashboard showing real document metrics (never fabricated in Demo Mode),
 * quick navigation actions, recent documents, and honest activity state.
 */
export default function DashboardPage({ onNavigateToChat, onNavigateToDocuments }) {
  const { documents, pagination, activeQuery, isLoading, isDemoMode, loadDocuments } =
    useDocuments();

  useEffect(() => {
    if (
      !isDemoMode &&
      (activeQuery?.documentType !== 'all' ||
        activeQuery?.category !== 'all' ||
        activeQuery?.page !== 1 ||
        (activeQuery?.limit ?? 20) < 100)
    ) {
      loadDocuments({ documentType: 'all', category: 'all', page: 1, limit: 100 });
    }
    // Reset to unfiltered overview only when Dashboard mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const statsAvailable = !isLoading && !isDemoMode;
  const totalCount =
    typeof pagination?.totalItems === 'number' ? pagination.totalItems : documents.length;
  const hasMultiplePages =
    typeof pagination?.totalPages === 'number' && pagination.totalPages > 1;
  const pageScopeNote = hasMultiplePages
    ? `Loaded page (${documents.length} of ${totalCount})`
    : null;
  const indexedCount = documents.filter((doc) => doc.status === 'indexed').length;
  const processingCount = documents.filter(
    (doc) => doc.status === 'processing' || doc.status === 'uploading'
  ).length;
  const failedCount = documents.filter((doc) => doc.status === 'failed').length;

  const recentDocuments = [...documents]
    .sort((a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime())
    .slice(0, 5);

  const statCards = [
    {
      label: 'Total Documents',
      value: statsAvailable ? totalCount : '—',
      foot: isDemoMode
        ? 'Unavailable in Demo Mode'
        : isLoading
          ? 'Loading library...'
          : 'Official & personal files',
      icon: FileTextIcon,
      tone: 'is-primary',
    },
    {
      label: 'Indexed Documents',
      value: statsAvailable ? indexedCount : '—',
      foot: isDemoMode
        ? 'Requires /api/documents'
        : isLoading
          ? 'Loading library...'
          : pageScopeNote || 'Ready for vector retrieval',
      icon: CheckCircleIcon,
      tone: 'is-success',
    },
    {
      label: 'Processing Documents',
      value: statsAvailable ? processingCount : '—',
      foot: isDemoMode
        ? 'Requires /api/documents'
        : isLoading
          ? 'Loading library...'
          : pageScopeNote || 'Currently chunking & embedding',
      icon: ClockIcon,
      tone: 'is-info',
    },
    {
      label: 'Failed Documents',
      value: statsAvailable ? failedCount : '—',
      foot: isDemoMode
        ? 'Requires /api/documents'
        : isLoading
          ? 'Loading library...'
          : pageScopeNote || 'Needs attention or re-upload',
      icon: AlertCircleIcon,
      tone: 'is-error',
    },
  ];

  return (
    <div className="workspace-view-stack">
      <PageHeader
        title="Welcome back!"
        description="Your campus knowledge workspace."
        badge={
          isDemoMode ? (
            <Badge variant="warning">Demo Mode · Backend Disconnected</Badge>
          ) : (
            <Badge variant="primary">Campus RAG Workspace</Badge>
          )
        }
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => loadDocuments({ documentType: 'all', category: 'all', page: 1, limit: 100 })}
              disabled={isLoading}
            >
              {isLoading ? 'Refreshing...' : 'Refresh'}
            </Button>
            <Button variant="primary" onClick={onNavigateToChat}>
              <SparklesIcon />
              <span>Ask AI Assistant</span>
            </Button>
          </>
        }
      />

      {isDemoMode && (
        <div className="docs-demo-banner" role="status" aria-live="polite">
          <span className="docs-demo-badge">Demo Mode</span>
          <p className="docs-demo-text">
            Backend APIs at <code>/api/documents</code> are not connected. Live document statistics
            are hidden so sample previews are never reported as real indexed counts.
          </p>
        </div>
      )}

      <section aria-label="Quick actions">
        <div className="dash-quick-grid">
          <button
            type="button"
            className="ui-card ui-card-interactive dash-quick-card"
            onClick={onNavigateToChat}
          >
            <span className="dash-quick-icon" aria-hidden="true">
              <MessageSquareIcon />
            </span>
            <span className="dash-quick-copy">
              <span className="dash-quick-title">
                <span>Ask AI Assistant</span>
                <ArrowRightIcon />
              </span>
              <span className="dash-quick-desc">
                Query campus rules or attach a study document for grounded citations.
              </span>
            </span>
          </button>

          <button
            type="button"
            className="ui-card ui-card-interactive dash-quick-card"
            onClick={onNavigateToDocuments}
          >
            <span className="dash-quick-icon" aria-hidden="true">
              <UploadCloudIcon />
            </span>
            <span className="dash-quick-copy">
              <span className="dash-quick-title">
                <span>Upload Documents</span>
                <ArrowRightIcon />
              </span>
              <span className="dash-quick-desc">
                Add personal PDF, DOCX, or TXT files (up to 10 MB each).
              </span>
            </span>
          </button>

          <button
            type="button"
            className="ui-card ui-card-interactive dash-quick-card"
            onClick={onNavigateToDocuments}
          >
            <span className="dash-quick-icon" aria-hidden="true">
              <FolderOpenIcon />
            </span>
            <span className="dash-quick-copy">
              <span className="dash-quick-title">
                <span>Browse Documents</span>
                <ArrowRightIcon />
              </span>
              <span className="dash-quick-desc">
                Inspect official handbooks and manage your private study uploads.
              </span>
            </span>
          </button>
        </div>
      </section>

      <section aria-label="Document statistics">
        <div className="dash-stats-grid">
          {statCards.map((card) => {
            const Icon = card.icon;
            return (
              <Card key={card.label} className="dash-stat-card">
                <div className="dash-stat-top">
                  <p className="dash-stat-label">{card.label}</p>
                  <span className={`dash-stat-icon ${card.tone}`} aria-hidden="true">
                    <Icon />
                  </span>
                </div>
                <p className="dash-stat-value">{card.value}</p>
                <p className="dash-stat-foot">{card.foot}</p>
              </Card>
            );
          })}
        </div>
      </section>

      <div className="dash-main-grid">
        <Card className="dash-section-card">
          <div className="dash-section-header">
            <h3 className="dash-section-title">
              {isDemoMode ? 'Document Previews (Demo Mode)' : 'Recent Documents'}
            </h3>
            <Button variant="ghost" size="sm" onClick={onNavigateToDocuments}>
              <span>View all</span>
              <ArrowRightIcon />
            </Button>
          </div>

          {isLoading ? (
            <div className="docs-loading-card">
              <LoadingSpinner label="Loading workspace documents..." />
            </div>
          ) : recentDocuments.length === 0 ? (
            <EmptyState
              title="No documents in your workspace yet"
              description="Upload PDF, DOCX, or TXT files from the Documents page to inspect their indexing status here."
              action={
                <Button variant="secondary" size="sm" onClick={onNavigateToDocuments}>
                  Go to Documents
                </Button>
              }
            />
          ) : (
            <ul className="dash-recent-list">
              {recentDocuments.map((doc) => (
                <li key={doc.documentId} className="dash-recent-row">
                  <div className="dash-recent-info">
                    <p className="dash-recent-name" title={doc.documentName}>
                      {doc.documentName}
                    </p>
                    <p className="dash-recent-meta">
                      <span>{doc.fileTypeLabel}</span>
                      <span>{getCategoryLabel(doc.category)}</span>
                      <span>{formatShortDate(doc.uploadedAt)}</span>
                    </p>
                  </div>
                  <StatusBadge status={doc.status} isDemoPreview={doc.isDemoPreview} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="dash-section-card">
          <div className="dash-section-header">
            <h3 className="dash-section-title">Recent Activity</h3>
            <Badge variant="neutral">Live feed unavailable</Badge>
          </div>

          <EmptyState
            icon={ClockIcon}
            title="No activity history endpoint connected"
            description="Your workspace does not pull a persistent server activity log yet. Use Helpdesk Chat or Documents to start a session."
            action={
              <Button variant="secondary" size="sm" onClick={onNavigateToChat}>
                Open Helpdesk Chat
              </Button>
            }
          />
        </Card>
      </div>
    </div>
  );
}
