/**
 * agent-bridge GUI entry point (rendered into <div id="root"> from index.html).
 * Styles are imported in order: tokens (CSS variables) → base (mockup components + extras).
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './app/App';
import { registerAllViews } from './views';
import { applyThemeState } from './core/theme';

// Apply the persisted theme before the first React render (index.html also does a pre-paint pass).
applyThemeState();
// Feature views register themselves (placeholder no-op in the foundation wave).
registerAllViews();

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
