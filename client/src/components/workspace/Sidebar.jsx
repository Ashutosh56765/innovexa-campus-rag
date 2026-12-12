import BrandLogo from '../auth/BrandLogo';
import {
  FileTextIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MessageSquareIcon,
  SettingsIcon,
  XIcon,
} from '../common/Icons';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboardIcon },
  { id: 'chat', label: 'Helpdesk Chat', icon: MessageSquareIcon },
  { id: 'documents', label: 'Documents', icon: FileTextIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

/**
 * Clean light SaaS navigation sidebar (250px fixed rail on desktop, slide-over drawer on mobile).
 */
export default function Sidebar({
  activePage,
  onSelectPage,
  userSummary,
  onLogout,
  isOpen,
  onClose,
}) {
  return (
    <aside
      id="workspace-sidebar"
      className={`workspace-sidebar ${isOpen ? 'is-open' : ''}`}
      aria-label="Workspace navigation"
    >
      <div className="workspace-sidebar-top">
        <div className="workspace-brand-row">
          <div className="workspace-brand">
            <BrandLogo />
            <div>
              <p className="workspace-brand-title">INNOVEXA</p>
              <p className="workspace-brand-subtitle">Campus RAG AI</p>
            </div>
          </div>

          <button
            type="button"
            className="workspace-sidebar-close"
            onClick={onClose}
            aria-label="Close navigation menu"
          >
            <XIcon />
          </button>
        </div>

        <nav aria-label="Workspace sections">
          <p className="workspace-nav-section-label">Workspace</p>
          <ul className="workspace-nav-list">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;

              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`workspace-nav-button ${isActive ? 'is-active' : ''}`}
                    onClick={() => onSelectPage(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <Icon />
                    <span>{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <div className="workspace-sidebar-footer">
        <section className="workspace-profile-card" aria-label="Signed-in user profile">
          <div className="workspace-avatar" aria-hidden="true">
            {userSummary.initials}
          </div>
          <div className="workspace-profile-meta">
            <p className="workspace-profile-name" title={userSummary.displayName}>
              {userSummary.displayName}
            </p>
            <p className="workspace-profile-email" title={userSummary.email}>
              {userSummary.email}
            </p>
          </div>
          <span className="workspace-role-pill">
            {userSummary.isDemo ? 'Demo' : userSummary.role}
          </span>
        </section>

        <button
          type="button"
          className="workspace-logout-button"
          onClick={onLogout}
        >
          <LogOutIcon />
          <span>Sign out</span>
        </button>
      </div>
    </aside>
  );
}
