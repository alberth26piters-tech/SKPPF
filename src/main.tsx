import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { FirebaseProvider } from './context/FirebaseContext.tsx';
import { bootstrapAppStorage } from './services/appStorage.ts';
import './index.css';

const rootEl = document.getElementById('root')!;

void bootstrapAppStorage().finally(() => {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <AuthProvider>
        <FirebaseProvider>
          <App />
        </FirebaseProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
});
