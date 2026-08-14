import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { DeviceGate } from './components/DeviceGate';

// Register service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <DeviceGate>
      <App />
    </DeviceGate>
  </StrictMode>
);
