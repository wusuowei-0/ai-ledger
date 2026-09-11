/**
 * Electron 主进程
 *
 * 启动逻辑：
 * 1. 如果 Vite 开发服务器 (http://localhost:5173) 正在运行 → 直接加载它（开发模式）
 *    使用方式：先 `npm run dev`，再 `npm run electron`
 * 2. 否则自动启动后端服务并加载 http://localhost:3000（生产模式，需先 `npm run build`）
 *    使用方式：`npm run build` 后直接 `npm run electron`
 */
const { app, BrowserWindow } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const DEV_URL = 'http://localhost:5173';
const PROD_URL = 'http://localhost:3000';
const ROOT = path.join(__dirname, '..');

let serverProcess = null;

function ping(url) {
  return new Promise(resolve => {
    const req = http.get(url, res => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitFor(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await ping(url)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

function startBackend() {
  const tsxBin = path.join(
    ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  );
  console.log('[Electron] 启动后端服务...');
  serverProcess = spawn(tsxBin, ['server/index.ts'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env },
  });
  serverProcess.on('exit', code => {
    console.log('[Electron] 后端进程退出:', code);
  });
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 860,
    minWidth: 360,
    minHeight: 640,
    title: 'AI 记账',
    autoHideMenuBar: true,
    backgroundColor: '#f9fafb',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // 优先尝试开发服务器
  if (await ping(DEV_URL)) {
    console.log('[Electron] 检测到 Vite 开发服务器，加载', DEV_URL);
    await win.loadURL(DEV_URL);
    return;
  }

  // 生产模式：确保后端已启动
  if (!(await ping(`${PROD_URL}/api/health`))) {
    startBackend();
    const ok = await waitFor(`${PROD_URL}/api/health`);
    if (!ok) {
      await win.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            '<h2 style="font-family:sans-serif;padding:40px">后端启动失败<br>请先运行 npm run build，或用 npm run dev 启动开发模式</h2>'
          )
      );
      return;
    }
  }
  console.log('[Electron] 加载生产地址', PROD_URL);
  await win.loadURL(PROD_URL);
}

app.whenReady().then(createWindow);

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('window-all-closed', () => {
  if (serverProcess) {
    try { serverProcess.kill(); } catch (e) { /* ignore */ }
  }
  app.quit();
});
