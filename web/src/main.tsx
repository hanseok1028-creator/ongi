import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initPWA } from './pwa';
import './styles.css';

initPWA();

async function start(): Promise<void> {
  /* 단독(Standalone) 빌드: sql.js + IndexedDB 로컬 백엔드를 먼저 깨운 뒤 앱을 렌더한다 */
  if (__STANDALONE__) {
    const { initStandalone } = await import('./standalone/bridge');
    await initStandalone();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
