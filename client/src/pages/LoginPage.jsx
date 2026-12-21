import { useNavigate, useSearchParams } from 'react-router-dom';
import PageTransition from '../components/PageTransition.jsx';
import { AuthPanel } from '../components/AuthModal.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';

export default function LoginPage() {
  useDocumentTitle('Sign In or Register', 'Access your verified ORBINETRA global reader identity.', { robots: 'noindex, nofollow' });
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initialMode = params.get('mode') === 'register'
    ? 'register'
    : params.get('mode') === 'forgot'
      ? 'forgot'
      : 'login';

  return (
    <PageTransition>
      <div className="container" style={{ paddingTop: 40, paddingBottom: 60 }}>
        <div className="auth-page-shell">
          <AuthPanel
            standalone
            mode={initialMode}
            onDone={() => navigate('/profile')}
          />
        </div>
      </div>
    </PageTransition>
  );
}
