import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initViewportInsets } from './lib/viewport';
import './styles/app.css';

initViewportInsets();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// 注册 Service Worker（仅生产构建）：离线可打开应用外壳
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[sw] 注册失败', err);
    });
  });
}
