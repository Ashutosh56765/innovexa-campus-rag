/**
 * Reusable SaaS surface card container.
 */
export default function Card({ interactive = false, className = '', children, ...props }) {
  return (
    <div
      className={['ui-card', interactive ? 'ui-card-interactive' : '', className]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
    </div>
  );
}
