import { useTheme } from '../../hooks/useTheme';
import { MoonIcon, SunIcon } from '../common/Icons';
import BrandLogo from './BrandLogo';

/**
 * Clean two-column SaaS authentication shell with subtle product illustration preview.
 */
export default function AuthLayout({ children }) {
  const { isDark, toggleTheme } = useTheme();
  return (
    <div className="auth-shell">
      <aside className="auth-brand-pane" aria-label="INNOVEXA platform overview">
        <div className="auth-brand-inner">
          <header className="auth-brand-header">
            <BrandLogo />
            <div>
              <p className="auth-brand-name">INNOVEXA</p>
              <p className="auth-brand-subtitle">AI Campus Helpdesk &amp; Document Q&amp;A</p>
            </div>
          </header>

          <div className="auth-brand-copy">
            <span className="auth-pill">Academic AI Project</span>
            <h1>Answers grounded in your official campus documents.</h1>
            <p className="auth-brand-lead">
              Search handbooks, examination schedules, syllabi, and personal study notes in one
              citation-backed AI workspace.
            </p>
          </div>

          <div className="auth-illustration-card" aria-hidden="true">
            <div className="auth-illustration-top">
              <span className="auth-illustration-dot" />
              <span className="auth-illustration-bar" />
              <span className="auth-illustration-tag">Citation Verified</span>
            </div>
            <div className="auth-illustration-lines">
              <span className="auth-illustration-line is-wide" />
              <span className="auth-illustration-line is-mid" />
            </div>
            <div className="auth-illustration-chips">
              <span>Handbook.pdf &middot; p.14</span>
              <span>Exam_Rules.docx &middot; p.2</span>
            </div>
          </div>

          <footer className="auth-brand-footer">
  <p>Academic Capstone Project &middot; AI-Powered Document Q&amp;A &middot;  Student Privacy</p>
  <p>
    INNOVEXA is an academic capstone prototype developed by a student team.
    It is not an official university website or authentication portal.
  </p>
</footer>
        </div>
      </aside>

      <main className="auth-form-pane">
        <div className="auth-theme-bar">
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
        </div>
        <div className="auth-form-container">{children}</div>
      </main>
    </div>
  );
}
