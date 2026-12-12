import { useState } from 'react';
import Badge from '../components/common/Badge';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import {
  LogOutIcon,
  MoonIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SunIcon,
  UserIcon,
} from '../components/common/Icons';
import PageHeader from '../components/common/PageHeader';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { getApiBaseUrl } from '../services/apiClient';
import { checkApiHealth } from '../services/authService';

/**
 * Settings page presenting account details, security/API health check,
 * and persistent Light/Dark theme selection.
 */
export default function SettingsPage() {
  const { currentUser, isDemoAuth, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const [healthState, setHealthState] = useState({ status: 'idle', message: '' });

  const handleCheckConnection = async () => {
    setHealthState({ status: 'checking', message: 'Checking /api/health...' });
    try {
      const data = await checkApiHealth();
      setHealthState({
        status: 'ok',
        message: `Connected (${data?.status || 'ok'}${data?.timestamp ? ` · ${new Date(data.timestamp).toLocaleTimeString()}` : ''})`,
      });
    } catch (error) {
      setHealthState({
        status: 'error',
        message: error?.message || 'Unable to reach /api/health.',
      });
    }
  };

  return (
    <div className="workspace-view-stack">
      <PageHeader
        title="Settings"
        description="View your active account details, session security, and workspace configuration."
        badge={
          <Badge variant={isDemoAuth ? 'warning' : 'primary'}>
            {isDemoAuth ? 'Demo Auth Session' : 'Authenticated Session'}
          </Badge>
        }
      />

      <div className="settings-grid">
        <Card className="settings-card">
          <div className="settings-card-header">
            <h3 className="settings-card-title">
              <UserIcon />
              <span>Account Information</span>
            </h3>
            <Badge variant={isDemoAuth ? 'warning' : 'success'}>
              {isDemoAuth ? 'Demo Preview' : 'Active'}
            </Badge>
          </div>

          <dl className="settings-dl">
            <div className="settings-dl-row">
              <dt>Full name</dt>
              <dd>{currentUser?.fullName || 'Campus Student'}</dd>
            </div>
            <div className="settings-dl-row">
              <dt>Email address</dt>
              <dd>{currentUser?.email || 'student@campus.edu'}</dd>
            </div>
            <div className="settings-dl-row">
              <dt>Assigned role</dt>
              <dd style={{ textTransform: 'capitalize' }}>
                {currentUser?.role || 'student'}
              </dd>
            </div>
          </dl>

          <p className="settings-note">
            Account roles are strictly assigned by the backend server and cannot be escalated
            from the frontend.
          </p>
        </Card>

        <Card className="settings-card">
          <div className="settings-card-header">
            <h3 className="settings-card-title">
              <UserIcon />
              <span>Profile</span>
            </h3>
            <Badge variant="neutral">Read-only</Badge>
          </div>

          <p className="settings-note">
            Profile editing and password reset endpoints are not implemented on the backend yet.
            Contact your campus administrator if your institutional account details require updates.
          </p>
        </Card>

        <Card className="settings-card">
          <div className="settings-card-header">
            <h3 className="settings-card-title">
              <ShieldCheckIcon />
              <span>Security &amp; API Connection</span>
            </h3>
            <Badge variant="primary">JWT Bearer</Badge>
          </div>

          <dl className="settings-dl">
            <div className="settings-dl-row">
              <dt>Authentication mode</dt>
              <dd>{isDemoAuth ? 'Offline Demo Preview (No Token)' : 'JWT Bearer Session'}</dd>
            </div>
            <div className="settings-dl-row">
              <dt>API Base URL</dt>
              <dd>{getApiBaseUrl()}</dd>
            </div>
            {healthState.status !== 'idle' && (
              <div className="settings-dl-row">
                <dt>Health check</dt>
                <dd>{healthState.message}</dd>
              </div>
            )}
          </dl>

          <div className="settings-actions-row">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCheckConnection}
              disabled={healthState.status === 'checking'}
            >
              {healthState.status === 'checking' ? 'Checking...' : 'Test /api/health'}
            </Button>
            <Button variant="danger-outline" size="sm" onClick={logout}>
              <LogOutIcon />
              <span>Sign out</span>
            </Button>
          </div>
        </Card>

        <Card className="settings-card">
          <div className="settings-card-header">
            <h3 className="settings-card-title">
              <SettingsIcon />
              <span>Appearance</span>
            </h3>
            <Badge variant="primary">
              {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
            </Badge>
          </div>

          <p className="settings-note">
            Choose your workspace theme. Your preference is saved locally in your browser and
            applied immediately across all pages.
          </p>

          <div
            className="settings-theme-options"
            role="radiogroup"
            aria-label="Workspace color theme"
          >
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'light'}
              className={`settings-theme-option ${theme === 'light' ? 'is-active' : ''}`}
              onClick={() => setTheme('light')}
            >
              <span className="settings-theme-icon" aria-hidden="true">
                <SunIcon />
              </span>
              <span>
                <span className="settings-theme-label">Light Mode</span>
                <span className="settings-theme-hint">Crisp daylight SaaS surface</span>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={theme === 'dark'}
              className={`settings-theme-option ${theme === 'dark' ? 'is-active' : ''}`}
              onClick={() => setTheme('dark')}
            >
              <span className="settings-theme-icon" aria-hidden="true">
                <MoonIcon />
              </span>
              <span>
                <span className="settings-theme-label">Dark Mode</span>
                <span className="settings-theme-hint">Deep navy night palette</span>
              </span>
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}
