import Badge from './Badge';

const STATUS_MAP = {
  indexed: { label: 'Indexed', variant: 'success' },
  processing: { label: 'Processing', variant: 'info' },
  uploading: { label: 'Uploading...', variant: 'primary' },
  failed: { label: 'Failed', variant: 'error' },
  demo_preview: { label: 'Demo Preview · Not Uploaded', variant: 'warning' },
};

/**
 * Displays a consistent document or workflow status badge.
 */
export default function StatusBadge({ status, isDemoPreview = false, className = '' }) {
  const key = isDemoPreview || status === 'demo_preview' ? 'demo_preview' : status;
  const meta = STATUS_MAP[key] || STATUS_MAP.indexed;

  return (
    <Badge variant={meta.variant} className={className}>
      {meta.label}
    </Badge>
  );
}
