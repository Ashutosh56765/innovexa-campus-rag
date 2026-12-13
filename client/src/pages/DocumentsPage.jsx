import { useEffect, useMemo, useState } from 'react';
import '../assets/documents.css';
import Badge from '../components/common/Badge';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import { MessageSquareIcon, SearchIcon } from '../components/common/Icons';
import Input from '../components/common/Input';
import PageHeader from '../components/common/PageHeader';
import DocumentLibraryList from '../components/documents/DocumentLibraryList';
import DocumentUploadDropzone from '../components/documents/DocumentUploadDropzone';
import { useDocuments } from '../hooks/useDocuments';
import { CATEGORY_OPTIONS } from '../utils/chatHelpers';

const DOCUMENT_FILTER_TABS = [
  { id: 'all', label: 'All Documents' },
  { id: 'official', label: 'Official Documents' },
  { id: 'personal', label: 'Personal Documents' },
  { id: 'processing', label: 'Processing' },
  { id: 'indexed', label: 'Indexed' },
  { id: 'failed', label: 'Failed' },
];

/**
 * Campus & Personal Document Management page supporting sequential student uploads,
 * drag-and-drop selection, status/type/category tabs, search, pagination, and modal deletion.
 */
export default function DocumentsPage({
  searchQuery = '',
  onSearchQueryChange,
  onNavigateToChat,
}) {
  const [selectedDocumentType, setSelectedDocumentType] = useState('personal');
  const [selectedCategory, setSelectedCategory] = useState('other');
  const [activeTab, setActiveTab] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');

  const {
    documents,
    pagination,
    activeQuery,
    userRole,
    canUploadOfficial,
    isLoading,
    isUploading,
    uploadProgress,
    deletingIds,
    isDemoMode,
    feedback,
    loadDocuments,
    clearFeedback,
    uploadDocumentsSequentially,
    retryDocument,
    removeDocument,
  } = useDocuments();

  useEffect(() => {
    if (
      !isDemoMode &&
      (activeQuery?.documentType !== 'all' ||
        activeQuery?.category !== 'all' ||
        activeQuery?.page !== 1)
    ) {
      loadDocuments({ documentType: 'all', category: 'all', page: 1, limit: 20 });
    }
    // Reset stale filtered library only when DocumentsPage mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolvedApiType =
    activeTab === 'official' || activeTab === 'personal' ? activeTab : 'all';

  const handleFilesSelected = async (fileList) => {
    await uploadDocumentsSequentially(fileList, {
      documentType: canUploadOfficial ? selectedDocumentType : 'personal',
      category: selectedCategory,
    });
  };

  const handleRefresh = () => {
    loadDocuments({
      documentType: resolvedApiType,
      category: filterCategory,
    });
  };

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    const nextApiType = nextTab === 'official' || nextTab === 'personal' ? nextTab : 'all';
    if (!isDemoMode) {
      loadDocuments({
        documentType: nextApiType,
        category: filterCategory,
        page: 1,
      });
    }
  };

  const handleCategoryFilterChange = (nextCategory) => {
    setFilterCategory(nextCategory);
    if (!isDemoMode) {
      loadDocuments({
        documentType: resolvedApiType,
        category: nextCategory,
        page: 1,
      });
    }
  };

  const handlePageChange = (nextPage) => {
    loadDocuments({
      documentType: resolvedApiType,
      category: filterCategory,
      page: nextPage,
    });
  };

  const handleClearFilters = () => {
    onSearchQueryChange?.('');
    setActiveTab('all');
    setFilterCategory('all');
    if (!isDemoMode) {
      loadDocuments({ page: 1 });
    }
  };

  const filteredDocuments = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return documents.filter((doc) => {
      if (activeTab === 'official' || activeTab === 'personal') {
        if (doc.documentType !== activeTab) {
          return false;
        }
      } else if (activeTab === 'processing') {
        if (doc.status !== 'processing' && doc.status !== 'uploading') {
          return false;
        }
      } else if (activeTab === 'indexed' || activeTab === 'failed') {
        if (doc.status !== activeTab) {
          return false;
        }
      }

      if (filterCategory !== 'all' && doc.category !== filterCategory) {
        return false;
      }

      if (normalizedSearch) {
        const nameMatch = (doc.documentName || '').toLowerCase().includes(normalizedSearch);
        const titleMatch = (doc.title || '').toLowerCase().includes(normalizedSearch);
        if (!nameMatch && !titleMatch) {
          return false;
        }
      }

      return true;
    });
  }, [documents, activeTab, filterCategory, searchQuery]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || activeTab !== 'all' || filterCategory !== 'all'
  );

  return (
    <div className="workspace-view-stack">
      <PageHeader
        title="Documents"
        description="Manage your campus and personal knowledge base."
        badge={
          isDemoMode ? (
            <Badge variant="warning">Demo Mode · Offline Preview</Badge>
          ) : (
            <Badge variant="primary">Knowledge Base</Badge>
          )
        }
        actions={
          <>
            <Button
              variant="secondary"
              onClick={handleRefresh}
              disabled={isLoading || isUploading}
            >
              {isLoading ? 'Refreshing...' : 'Refresh'}
            </Button>
            <Button variant="primary" onClick={onNavigateToChat}>
              <MessageSquareIcon />
              <span>Helpdesk Chat</span>
            </Button>
          </>
        }
      />

      {isDemoMode && (
        <div className="docs-demo-banner" role="status" aria-live="polite">
          <span className="docs-demo-badge">Demo Mode</span>
          <p className="docs-demo-text">
            Backend endpoints at <code>/api/documents</code> are not connected yet. Sample
            official documents and any files you drop are shown as local UI previews only and
            have <strong>not</strong> been uploaded or indexed for RAG answers.
          </p>
        </div>
      )}

      {feedback && (
        <div
          className={`docs-feedback-banner is-${feedback.type}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          <p>{feedback.message}</p>
          <button
            type="button"
            className="docs-feedback-dismiss"
            onClick={clearFeedback}
            aria-label="Dismiss status message"
          >
            Dismiss
          </button>
        </div>
      )}

      <DocumentUploadDropzone
        canUploadOfficial={canUploadOfficial}
        documentType={canUploadOfficial ? selectedDocumentType : 'personal'}
        onDocumentTypeChange={setSelectedDocumentType}
        category={selectedCategory}
        onCategoryChange={setSelectedCategory}
        onFilesSelected={handleFilesSelected}
        isUploading={isUploading}
        uploadProgress={uploadProgress}
        isDemoMode={isDemoMode}
      />

      <Card className="docs-filter-card">
        <div className="docs-filter-tabs" role="tablist" aria-label="Filter documents by type or status">
          {DOCUMENT_FILTER_TABS.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`docs-filter-tab ${isSelected ? 'is-active' : ''}`}
                onClick={() => handleTabChange(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="docs-filter-controls">
          <div className="docs-search-field">
            <SearchIcon className="docs-search-icon" />
            <label htmlFor="docs-search-input" className="docs-sr-only">
              Search documents by name
            </label>
            <Input
              id="docs-search-input"
              type="search"
              className="docs-search-input"
              placeholder="Search documents by name..."
              value={searchQuery}
              onChange={(event) => onSearchQueryChange?.(event.target.value)}
            />
          </div>

          <div className="docs-filter-selects">
            <label htmlFor="docs-category-filter" className="docs-sr-only">
              Filter by category
            </label>
            <select
              id="docs-category-filter"
              className="docs-category-select"
              value={filterCategory}
              onChange={(event) => handleCategoryFilterChange(event.target.value)}
              aria-label="Filter by document category"
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                Reset
              </Button>
            )}
          </div>
        </div>
      </Card>

      <DocumentLibraryList
        documents={filteredDocuments}
        userRole={userRole}
        activeFilterTab={activeTab}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        pagination={pagination}
        onPageChange={handlePageChange}
        isLoading={isLoading}
        isUploading={isUploading}
        deletingIds={deletingIds}
        onRetryDocument={retryDocument}
        onDeleteDocument={removeDocument}
      />
    </div>
  );
}
