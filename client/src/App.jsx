import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext.jsx';
import Navbar from './components/Navbar.jsx';
import Footer from './components/Footer.jsx';
import AuthModal from './components/AuthModal.jsx';
import Toast from './components/Toast.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import CinematicIntro from './components/CinematicIntro.jsx';
import { useDocumentTitle } from './hooks/useDocumentTitle.js';
import { EmptyState, LoadingGrid } from './components/StateViews.jsx';

import HomePage from './pages/HomePage.jsx';
import CategoryFeedPage from './pages/CategoryFeedPage.jsx';
import ArticleDetailPage from './pages/ArticleDetailPage.jsx';

const CountryExplorerPage = lazy(() => import('./pages/CountryExplorerPage.jsx'));
const SearchPage = lazy(() => import('./pages/SearchPage.jsx'));
const SavedArticlesPage = lazy(() => import('./pages/SavedArticlesPage.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'));
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'));
const AboutPage = lazy(() => import('./pages/AboutPage.jsx'));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage.jsx'));
const ContactPage = lazy(() => import('./pages/ContactPage.jsx'));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function NotFoundPage() {
  const navigate = useNavigate();
  useDocumentTitle('Page Not Found', 'The requested ORBINETRA news desk or page could not be found.', {
    robots: 'noindex, nofollow'
  });
  return (
    <div className="container" style={{ paddingTop: 48 }}>
      <h1 className="sr-only">Page Not Found</h1>
      <EmptyState
        title="Page not found"
        message="The news desk or page you requested does not exist."
        actionLabel="Return Home"
        onAction={() => navigate('/')}
      />
    </div>
  );
}

function AppShell() {
  const { introOpen, completeIntro } = useApp();
  const [introRevealing, setIntroRevealing] = useState(false);

  useEffect(() => {
    if (introOpen) {
      setIntroRevealing(false);
    }
  }, [introOpen]);

  return (
    <>
      <div
        className="app-shell"
        aria-hidden={introOpen && !introRevealing ? 'true' : undefined}
        style={introOpen && !introRevealing ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
      >
        <div className="ambient-aura" aria-hidden="true" />
        <Navbar />
        <main className="main-content">
          <Suspense fallback={<div className="container" style={{ paddingTop: 36 }}><LoadingGrid count={3} /></div>}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/latest" element={<CategoryFeedPage forcedCategory="Latest" />} />
              <Route path="/breaking" element={<CategoryFeedPage forcedCategory="Breaking" />} />
              <Route path="/world" element={<CategoryFeedPage forcedCategory="World" />} />
              <Route path="/category/:slug" element={<CategoryFeedPage />} />
              <Route path="/country" element={<CountryExplorerPage />} />
              <Route path="/country/:code" element={<CountryExplorerPage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/article/:slug" element={<ArticleDetailPage />} />
              <Route path="/saved" element={<SavedArticlesPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/admin" element={<AdminDashboardPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </main>
        <Footer />
        <AuthModal />
        <Toast />
      </div>

      {introOpen && (
        <CinematicIntro
          open={introOpen}
          onRevealStart={() => setIntroRevealing(true)}
          onComplete={completeIntro}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppProvider>
          <ScrollToTop />
          <AppShell />
        </AppProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
