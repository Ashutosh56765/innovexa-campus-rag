/**
 * Consistent page header displaying title, description, optional badge, and right-aligned actions.
 */
export default function PageHeader({ title, description, badge, actions }) {
  return (
    <header className="saas-page-header">
      <div className="saas-page-header-copy">
        <div className="saas-page-header-title-row">
          <h2 className="saas-page-header-title">{title}</h2>
          {badge}
        </div>
        {description && <p className="saas-page-header-description">{description}</p>}
      </div>
      {actions && <div className="saas-page-header-actions">{actions}</div>}
    </header>
  );
}
