import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ControllerPage } from './pages/ControllerPage.js';
import { HostPage } from './pages/HostPage.js';
import './styles.css';

const isController = window.location.pathname.startsWith('/controller');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isController ? <ControllerPage /> : <HostPage />}</StrictMode>,
);
