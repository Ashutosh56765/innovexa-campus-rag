import { useState } from 'react';
import { useTheme } from '../../hooks/useTheme';
import Badge from '../common/Badge';
import Dropdown from '../common/Dropdown';
import {
  ChevronDownIcon,
  LogOutIcon,
  MenuIcon,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from '../common/Icons';

/**
 * Sticky SaaS top navigation bar with page title, breadcrumb, quick document search,
 * theme toggle, and interactive user profile dropdown menu.
 */
export default function TopHeader({
  title,
  breadcrumb,
  userSummary,
  mobileNavOpen,
  onToggleMobileNav,
  menuButtonRef,
  onQuickSearch,
  onSelectPage,
  onLogout,
}) {
  const [searchValue, setSearchValue] = useState('');
  const { isDark, toggleTheme } = useTheme();

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    onQuickSearch?.(searchValue);
  };

  return (
    <header className="workspace-header">
      <div className="workspace-header-left">
        <button
          ref={menuButtonRef}
          type="button"
          className="workspace-menu-button"
          onClick={onToggleMobileNav}
          aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileNavOpen}
          aria-controls="workspace-sidebar"
        >
          <MenuIcon />
        </button>

        <div className="workspace-header-titles">
          <div className="workspace-breadcrumb" aria-label="Breadcrumb">
            <span>INNOVEXA</span>
            <span aria-hidden="true">/</span>
            <span>{breadcrumb || title}</span>
          </div>
          <h1 className="workspace-page-title">{title}</h1>
        </div>
      </div>

      <div className="workspace-header-right">
        <form className="workspace-top-search" onSubmit={handleSearchSubmit} role="search">
          <SearchIcon className="workspace-top-search-icon" />
          <label htmlFor="workspace-quick-search" className="docs-sr-only">
            Search campus documents
          </label>
          <input
            id="workspace-quick-search"
            type="search"
            className="workspace-top-search-input"
            placeholder="Search documents..."
            value={searchValue}
            onChange={(event) => setSearchValue(event.target.value)}
          />
        </form>

        <button
          type="button"
          className="workspace-theme-toggle"
          onClick={toggleTheme}
          aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-pressed={isDark}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        >
          {isDark ? <SunIcon /> : <MoonIcon />}
        </button>

        <Dropdown
          trigger={({ isOpen, toggle }) => (
            <button
              type="button"
              className="workspace-user-menu-trigger"
              onClick={toggle}
              aria-expanded={isOpen}
              aria-haspopup="menu"
              aria-label="Open user profile menu"
            >
              <span className="workspace-user-chip-avatar" aria-hidden="true">
                {userSummary.initials}
              </span>
              <span className="workspace-user-chip-info">
                <span className="workspace-user-chip-name">{userSummary.displayName}</span>
                <span className="workspace-user-chip-email">{userSummary.email}</span>
              </span>
              <Badge variant={userSummary.isDemo ? 'warning' : 'primary'}>
                {userSummary.isDemo ? `${userSummary.role} · Demo` : userSummary.role}
              </Badge>
              <ChevronDownIcon className="workspace-user-chevron" />
            </button>
          )}
        >
          {({ close }) => (
            <div>
              <div className="ui-dropdown-header">
                <p className="workspace-dropdown-name">{userSummary.displayName}</p>
                <p className="workspace-dropdown-email">{userSummary.email}</p>
              </div>
              <button
                type="button"
                className="ui-dropdown-item"
                role="menuitem"
                onClick={() => {
                  close();
                  onSelectPage?.('settings');
                }}
              >
                <SettingsIcon />
                <span>Settings</span>
              </button>
              <button
                type="button"
                className="ui-dropdown-item is-danger"
                role="menuitem"
                onClick={() => {
                  close();
                  onLogout?.();
                }}
              >
                <LogOutIcon />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </Dropdown>
      </div>
    </header>
  );
}
