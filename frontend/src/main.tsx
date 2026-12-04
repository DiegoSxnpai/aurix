// Must stay the first import: fills in crypto.randomUUID before any module uses it.
import './lib/polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App';
import { initApiBase } from './lib/api';
import '@fontsource-variable/sora';
import './index.css';
import './aurix/theme.css';

// AURIX has a single dark look (see docs/aurix/01-architecture-and-redesign-plan.md).
document.documentElement.classList.remove('light');
document.documentElement.classList.add('dark');

// Fetch the API base URL from the Tauri backend before rendering, so the
// backend port is defined in one place (the Rust shell). Outside Tauri this
// is a no-op.
initApiBase().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>,
  );
});
