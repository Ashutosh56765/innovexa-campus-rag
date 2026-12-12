import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from './Sidebar';
import TopHeader from './TopHeader';

const PAGE_METADATA = {
  dashboard: {
    title: 'Dashboard',
    breadcrumb: 'Dashboard',
  },
  chat: {
    title: 'Helpdesk Chat',
    breadcrumb: 'Helpdesk Chat',
  },
  documents: {
    title: 'Documents',
    breadcrumb: 'Documents',
  },
  settings: {
    title: 'Settings',
    breadcrumb: 'Settings',
  },
};

const DESKTOP_BREAKPOINT_PX = 992;

function getInitials(displayName, email) {
  const source = (displayName || email || 'IN').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/**
 * Authenticated SaaS workspace shell connecting the 250px light sidebar,
 * sticky top header, mobile drawer, and active view.
 */
export default function WorkspaceLayout({
  user,
  activePage,
  onSelectPage,
  onQuickSearch,
  onLogout,
  children,
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const menuButtonRef = useRef(null);

  const userSummary = useMemo(() => {
    const displayName = user?.fullName?.trim() || 'Campus Student';
    const email = user?.email?.trim() || 'student@campus.edu';
    const role = user?.role || 'student';

    return {
      displayName,
      email,
      role,
      isDemo: Boolean(user?.isDemo),
      initials: getInitials(displayName, email),
    };
  }, [user]);

  const currentPageMeta = PAGE_METADATA[activePage] || PAGE_METADATA.dashboard;

  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
  }, []);

  const handleSelectPage = useCallback(
    (pageId) => {
      onSelectPage(pageId);
      setMobileNavOpen(false);
    },
    [onSelectPage]
  );

  const handleLogoutClick = useCallback(() => {
    setMobileNavOpen(false);
    onLogout();
  }, [onLogout]);

  useEffect(() => {
    if (!mobileNavOpen) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    const handleResize = () => {
      if (window.innerWidth >= DESKTOP_BREAKPOINT_PX) {
        setMobileNavOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mobileNavOpen]);

  return (
    <div className="workspace-shell">
      <Sidebar
        activePage={activePage}
        onSelectPage={handleSelectPage}
        userSummary={userSummary}
        onLogout={handleLogoutClick}
        isOpen={mobileNavOpen}
        onClose={closeMobileNav}
      />

      {mobileNavOpen && (
        <div
          className="workspace-backdrop"
          onClick={closeMobileNav}
          aria-hidden="true"
        />
      )}

      <div className="workspace-main-column">
        <TopHeader
          title={currentPageMeta.title}
          breadcrumb={currentPageMeta.breadcrumb}
          userSummary={userSummary}
          mobileNavOpen={mobileNavOpen}
          onToggleMobileNav={() => setMobileNavOpen((prev) => !prev)}
          menuButtonRef={menuButtonRef}
          onQuickSearch={onQuickSearch}
          onSelectPage={handleSelectPage}
          onLogout={handleLogoutClick}
        />

        <main className="workspace-content">{children}</main>
      </div>
    </div>
  );
}
