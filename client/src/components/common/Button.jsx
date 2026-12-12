/**
 * Reusable SaaS button primitive supporting primary, secondary, ghost, and danger variants.
 */
export default function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const variantClass = `ui-btn-${variant}`;
  const sizeClass = size === 'sm' ? 'ui-btn-sm' : '';

  return (
    <button
      type={type}
      className={['ui-btn', variantClass, sizeClass, className].filter(Boolean).join(' ')}
      {...props}
    >
      {children}
    </button>
  );
}
