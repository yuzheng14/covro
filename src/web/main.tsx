import './lib/theme';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { passwordMode } from './lib/login-session';
import { LoginGate } from './components/LoginGate';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {passwordMode ? (
      <LoginGate>
        <App />
      </LoginGate>
    ) : (
      <App />
    )}
  </StrictMode>,
);
