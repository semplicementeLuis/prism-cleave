import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const ControllerPage = lazy(() =>
  import('./pages/ControllerPage.js').then((m) => ({ default: m.ControllerPage })),
);
const HostPage = lazy(() =>
  import('./pages/HostPage.js').then((m) => ({ default: m.HostPage })),
);

const isController = window.location.pathname.startsWith('/controller');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      {isController ? <ControllerPage /> : <HostPage />}
    </Suspense>
  </StrictMode>,
);
