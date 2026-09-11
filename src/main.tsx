import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { APP_CONFIG } from './config';
import 'tdesign-react/esm/style/index.js';
import './index.css';

// 设置页面标题
document.title = APP_CONFIG.name;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);

// PWA：仅在「生产构建 + 安全上下文」下注册 Service Worker，实现离线打开应用
if ('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// 云同步：打开页面 / 从后台切回时，若已登录则静默同步（失败不打扰）
import { autoSync } from './ledger/auth';
autoSync();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') autoSync();
});
