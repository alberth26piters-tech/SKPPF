import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { FirebaseProvider } from './context/FirebaseContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AuthProvider>
      <FirebaseProvider>
        <App />
      </FirebaseProvider>
    </AuthProvider>
  </ErrorBoundary>
);
