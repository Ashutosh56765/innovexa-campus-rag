import { useRef, useState } from 'react';
import {
  DOCUMENT_ACCEPT_ATTRIBUTE,
  DOCUMENT_CATEGORIES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_SIZE_MB,
} from '../../utils/documentValidation';
import Button from '../common/Button';
import Card from '../common/Card';
import { UploadCloudIcon } from '../common/Icons';

/**
 * Accessible drag-and-drop and file-picker upload panel supporting multiple
 * PDF, DOCX, and TXT files uploaded individually and sequentially.
 */
export default function DocumentUploadDropzone({
  canUploadOfficial = false,
  documentType = 'personal',
  onDocumentTypeChange,
  category,
  onCategoryChange,
  onFilesSelected,
  isUploading,
  uploadProgress,
  isDemoMode,
}) {
  const [isDragActive, setIsDragActive] = useState(false);
  const fileInputRef = useRef(null);
  const dragDepthRef = useRef(0);

  const openFilePicker = () => {
    if (!isUploading) {
      fileInputRef.current?.click();
    }
  };

  const handleFileInputChange = (event) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      onFilesSelected(files);
    }
    event.target.value = '';
  };

  const handleDragEnter = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isUploading) {
      return;
    }
    dragDepthRef.current += 1;
    setIsDragActive(true);
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isUploading && event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    if (isUploading) {
      return;
    }

    const droppedFiles = event.dataTransfer?.files;
    if (droppedFiles && droppedFiles.length > 0) {
      onFilesSelected(droppedFiles);
    }
  };

  return (
    <Card className="docs-upload-card" aria-labelledby="docs-upload-heading">
      <div className="docs-upload-header">
        <div>
          <h3 id="docs-upload-heading" className="docs-upload-title">
            {canUploadOfficial ? 'Upload Campus or Personal Documents' : 'Upload Personal Study Documents'}
          </h3>
          <p className="docs-upload-subtitle">
            PDF, DOCX, or TXT files up to {MAX_UPLOAD_SIZE_MB} MB each (maximum{' '}
            {MAX_UPLOAD_FILES} files per upload).
          </p>
        </div>

        <div className="docs-upload-controls">
          {canUploadOfficial && (
            <div className="docs-category-field">
              <label htmlFor="docs-type-select" className="docs-category-label">
                Visibility
              </label>
              <select
                id="docs-type-select"
                className="docs-category-select"
                value={documentType}
                onChange={(event) => onDocumentTypeChange?.(event.target.value)}
                disabled={isUploading}
              >
                <option value="personal">Personal Study</option>
                <option value="official">Official Campus</option>
              </select>
            </div>
          )}

          <div className="docs-category-field">
            <label htmlFor="docs-category-select" className="docs-category-label">
              Category
            </label>
            <select
              id="docs-category-select"
              className="docs-category-select"
              value={category}
              onChange={(event) => onCategoryChange(event.target.value)}
              disabled={isUploading}
            >
              {DOCUMENT_CATEGORIES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <Button
            variant="primary"
            className="docs-upload-primary-btn"
            onClick={openFilePicker}
            disabled={isUploading}
          >
            <UploadCloudIcon />
            <span>{isUploading ? 'Uploading...' : 'Upload Documents'}</span>
          </Button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="docs-sr-only"
        accept={DOCUMENT_ACCEPT_ATTRIBUTE}
        onChange={handleFileInputChange}
        disabled={isUploading}
        aria-label="Choose one or more PDF, DOCX, or TXT documents to upload"
      />

      <div
        className={`docs-dropzone ${isDragActive ? 'is-drag-active' : ''} ${
          isUploading ? 'is-uploading' : ''
        }`}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        role="region"
        aria-label="Drag and drop document upload area"
      >
        <div className="docs-dropzone-icon" aria-hidden="true">
          <UploadCloudIcon />
        </div>

        {isUploading && uploadProgress ? (
          <div className="docs-dropzone-copy" role="status" aria-live="polite">
            <p className="docs-dropzone-heading">
              {uploadProgress.total > 1
                ? `Uploading ${uploadProgress.total} files...`
                : `Uploading file ${uploadProgress.current} of ${uploadProgress.total}...`}
            </p>
            <p className="docs-dropzone-meta">{uploadProgress.fileName}</p>
          </div>
        ) : (
          <div className="docs-dropzone-copy">
            <p className="docs-dropzone-heading">
              {isDragActive
                ? 'Drop your documents here to begin upload'
                : 'Drag and drop PDF, DOCX, or TXT files here'}
            </p>
            <p className="docs-dropzone-meta">
              Or{' '}
              <button
                type="button"
                className="docs-browse-link"
                onClick={openFilePicker}
                disabled={isUploading}
              >
                browse files
              </button>{' '}
              from your computer &middot; Max {MAX_UPLOAD_FILES} files, {MAX_UPLOAD_SIZE_MB} MB
              each
              {isDemoMode ? ' · Demo Mode previews are local only' : ''}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
