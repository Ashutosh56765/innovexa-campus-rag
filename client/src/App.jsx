import { useEffect, useState } from 'react';
import './assets/auth.css';
import './assets/documents.css';
import './assets/workspace.css';
import AuthLayout from './components/auth/AuthLayout';
import WorkspaceLayout from './components/workspace/WorkspaceLayout';
import { AuthProvider } from './context/AuthContext';
import { DocumentsProvider } from './context/DocumentsContext';
import { ThemeProvider } from './context/ThemeContext';
import { useAuth } from './hooks/useAuth';
import ChatPage from './pages/ChatPage';
import DashboardPage from './pages/DashboardPage';
import DocumentsPage from './pages/DocumentsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import SettingsPage from './pages/SettingsPage';

const PAGE_TITLES = {
  dashboard: 'Dashboard | INNOVEXA Campus Helpdesk',
  chat: 'Helpdesk Chat | INNOVEXA Campus Helpdesk',
  documents: 'Documents | INNOVEXA Campus Helpdesk',
  settings: 'Settings | INNOVEXA Campus Helpdesk',
};

function AppShell() {
  const { currentUser, isRestoringSession, logout } = useAuth();
  const [authView, setAuthView] = useState('login');
  const [activePage, setActivePage] = useState('dashboard');
  const [documentSearchSeed, setDocumentSearchSeed] = useState('');

  useEffect(() => {
    if (!currentUser) {
      document.title =
        authView === 'login'
          ? 'Sign In | INNOVEXA Campus Helpdesk'
          : 'Create Account | INNOVEXA Campus Helpdesk';
      return;
    }

    document.title = PAGE_TITLES[activePage] || PAGE_TITLES.dashboard;
  }, [currentUser, authView, activePage]);

  const handleLogout = () => {
    logout();
    setActivePage('dashboard');
    setAuthView('login');
  };

  const handleQuickSearch = (query) => {
    setDocumentSearchSeed(query || '');
    setActivePage('documents');
  };

  if (isRestoringSession) {
    return (
      <AuthLayout>
        <section className="auth-card" aria-label="Restoring session">
          <header className="auth-card-header">
            <p className="auth-eyebrow">Member Portal</p>
            <h2>Checking session...</h2>
            <p className="auth-card-subtitle">
              Verifying your campus authentication with the backend server.
            </p>
          </header>
        </section>
      </AuthLayout>
    );
  }

  if (!currentUser) {
    return (
      <AuthLayout>
        {authView === 'login' ? (
          <LoginPage onSwitchToRegister={() => setAuthView('register')} />
        ) : (
          <RegisterPage onSwitchToLogin={() => setAuthView('login')} />
        )}
      </AuthLayout>
    );
  }

  return (
    <DocumentsProvider user={currentUser}>
      <WorkspaceLayout
        user={currentUser}
        activePage={activePage}
        onSelectPage={setActivePage}
        onQuickSearch={handleQuickSearch}
        onLogout={handleLogout}
      >
        {activePage === 'chat' ? (
          <ChatPage onNavigateToDocuments={() => setActivePage('documents')} />
        ) : activePage === 'documents' ? (
          <DocumentsPage
            searchQuery={documentSearchSeed}
            onSearchQueryChange={setDocumentSearchSeed}
            onNavigateToChat={() => setActivePage('chat')}
          />
        ) : activePage === 'settings' ? (
          <SettingsPage />
        ) : (
          <DashboardPage
            onNavigateToChat={() => setActivePage('chat')}
            onNavigateToDocuments={() => setActivePage('documents')}
          />
        )}
      </WorkspaceLayout>
    </DocumentsProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ThemeProvider>
  );
}
