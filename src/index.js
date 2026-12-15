import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import ErrorBoundary from './ErrorBoundary';
import { restoreSession } from './hooks/useAuth';

const root = ReactDOM.createRoot(document.getElementById('root'));
async function start() {
  try {
    await restoreSession();
  } catch {
    root.render(<p role="status">Reconnecting to the DMS server…</p>);
    setTimeout(start, 3000);
    return;
  }
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
start();
