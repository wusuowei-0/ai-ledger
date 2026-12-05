import { useEffect, useState } from 'react';
import { Wallet, CheckCircle2, XCircle, Smartphone, Database, CloudUpload, LogOut, UserCircle2 } from 'lucide-react';
import { api, getApiBase, setApiBase, apiUrl } from '../api';
import { localDb } from '../db';
import { auth, syncAll } from '../auth';

export function MePage() {
  const [budget, setBudget] = useState('');
  const [saved, setSaved] = useState(false);
  const [login, setLogin] = useState<{ isLoggedIn: boolean; provider?: string; method?: string; apiKey?: string; error?: string } | null>(null);
  const [backendUrl, setBackendUrl] = useState('');
  const [backendSaved, setBackendSaved] = useState(false);

  // 账号相关：登录显示以"令牌是否存在"为准，不能只看用户名（否则会出现假登录）
  const [user, setUser] = useState(auth.isLoggedIn() ? auth.getUsername() : '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    localDb.getSettings().then(s => setBudget(s.monthly_budget != null ? String(s.monthly_budget) : '')).catch(() => {});
    setBackendUrl(getApiBase());
    // 打开「我的」页时校验一次登录态：
    // 1) 有令牌但云端不认 → 清掉并提示重新登录
    // 2) 只有用户名没有令牌（历史脏数据）→ 同样切回未登录
    if (auth.isLoggedIn() || auth.getUsername()) {
      auth.verify().then(v => {
        if (!v.ok) {
          setUser('');
          setAuthMsg({ ok: false, text: '登录状态已失效，请重新登录一次（账单数据都在手机本地，不会丢）' });
        } else if (v.username) {
          setUser(v.username);
        } else {
          setUser('');
        }
      });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    fetch(apiUrl('/api/check-login'), { signal: controller.signal })
      .then(r => r.json())
      .then(setLogin)
      .catch(() => setLogin({ isLoggedIn: false, error: '检查超时，大概率未登录' }))
      .finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, []);

  const save = async () => {
    const num = budget === '' ? null : Number(budget);
    await localDb.saveSettings(num);
    // 同步到后端（best-effort，失败忽略）
    api.saveSettings(budget).catch(() => {});
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  const applyBackend = (url: string) => {
    setApiBase(url);
    setBackendUrl(url);
    setBackendSaved(true);
    setTimeout(() => setBackendSaved(false), 1500);
    // 保存后立即重新检测 AI 状态
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    fetch(apiUrl('/api/check-login'), { signal: controller.signal })
      .then(r => r.json())
      .then(setLogin)
      .catch(() => setLogin({ isLoggedIn: false, error: '检查超时，大概率地址无效或函数未启动' }))
      .finally(() => clearTimeout(timer));
  };

  const saveBackend = () => applyBackend(backendUrl);
  const useOfficialBackend = () => applyBackend('https://ai-ledger-end.pages.dev');

  // ===== 账号操作 =====
  const doAuth = async (mode: 'register' | 'login') => {
    if (!username.trim() || !password) {
      setAuthMsg({ ok: false, text: '请输入用户名和密码' });
      return;
    }
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      if (mode === 'register') await auth.register(username.trim(), password);
      else await auth.login(username.trim(), password);
      setUser(auth.getUsername());
      setPassword('');
    } catch (e: any) {
      setAuthMsg({ ok: false, text: e?.message || '操作失败，请稍后重试' });
      setAuthBusy(false);
      return;
    }
    // 走到这里说明登录/注册已成功；之后的云同步失败不再算登录失败，
    // 只作为提示展示（避免"刚登录成功却提示请重新登录"的误导）
    try {
      const r = await syncAll({ keepSessionOnAuthFail: true });
      setAuthMsg({ ok: true, text: mode === 'register' ? `注册成功，已备份 ${r.pushed} 条账单到云端` : '登录成功，数据已同步' });
    } catch (e: any) {
      setAuthMsg({ ok: false, text: `登录成功，但云同步暂时没成功：${e?.message || '未知原因'}。账单都还在手机本地，稍后点下方「立即同步」再试即可` });
    } finally {
      setAuthBusy(false);
    }
  };

  const doSync = async () => {
    setSyncMsg(null);
    try {
      const r = await syncAll();
      setSyncMsg({ ok: true, text: `同步完成：备份 ${r.pushed} 条，恢复 ${r.pulled} 条，删除 ${r.deleted} 条` });
    } catch (e: any) {
      const msg = e?.message || '同步失败，请稍后重试';
      // 带上当前实际使用的后端地址，方便一眼看出是不是地址配错
      setSyncMsg({ ok: false, text: `${msg}（当前后端：${getApiBase() || '网页自带（同源）'}）` });
      // 界面登录显示永远跟令牌对齐：没令牌就切回未登录，不允许"显示已登录却同步失败"
      setUser(auth.isLoggedIn() ? auth.getUsername() : '');
    }
  };

  const doLogout = async () => {
    await auth.logout();
    setUser('');
    setAuthMsg({ ok: true, text: '已退出登录（本地数据保留，重新登录可再同步）' });
  };

  return (
    <div className="pb-24 max-w-md mx-auto px-5">
      <div className="pt-10 pb-4">
        <h1 className="text-xl font-bold text-gray-900">我的</h1>
      </div>

      {/* 账号与云同步 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 mb-2">
          <CloudUpload size={16} className="text-emerald-500" /> 账号与云同步
        </div>
        {user ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm text-emerald-600">
              <UserCircle2 size={18} />
              <span>已登录：<strong>{user}</strong></span>
            </div>
            <p className="text-xs text-gray-400 leading-relaxed">
              <strong>立即同步</strong>＝把这台设备上的账单<strong>备份上云</strong> + 把云端账单<strong>拉回本机</strong>，两边合并去重。
              账单平时记在本机（离线可用），同步是防止换设备/清浏览器数据时丢失。
            </p>
            <div className="flex gap-2">
              <button
                onClick={doSync}
                className="flex-1 rounded-xl bg-emerald-500 text-white text-sm font-medium py-2.5 active:scale-95 transition-transform"
              >
                立即同步
              </button>
              <button
                onClick={doLogout}
                className="flex items-center justify-center gap-1 rounded-xl bg-gray-100 text-gray-600 text-sm font-medium px-4 py-2.5 active:scale-95 transition-transform"
              >
                <LogOut size={14} /> 退出
              </button>
            </div>
            {syncMsg && (
              <p className={`text-xs ${syncMsg.ok ? 'text-emerald-600' : 'text-red-500'}`}>{syncMsg.text}</p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-gray-400 leading-relaxed">
              注册账号后，账单自动备份云端，<strong>换设备登录即可恢复</strong>。不注册也照常使用（数据只在本地）。
            </p>
            <input
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="用户名（2-20 位）"
              autoComplete="username"
              className="w-full bg-gray-50 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="密码（至少 6 位）"
              autoComplete="new-password"
              className="w-full bg-gray-50 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
            <div className="flex gap-2">
              <button
                onClick={() => doAuth('register')}
                disabled={authBusy}
                className="flex-1 rounded-xl bg-emerald-500 text-white text-sm font-medium py-2.5 active:scale-95 transition-transform disabled:opacity-50"
              >
                {authBusy ? '处理中…' : '注册'}
              </button>
              <button
                onClick={() => doAuth('login')}
                disabled={authBusy}
                className="flex-1 rounded-xl bg-emerald-50 text-emerald-600 text-sm font-medium py-2.5 active:scale-95 transition-transform disabled:opacity-50"
              >
                {authBusy ? '处理中…' : '登录'}
              </button>
            </div>
            {authMsg && (
              <p className={`text-xs ${authMsg.ok ? 'text-emerald-600' : 'text-red-500'}`}>{authMsg.text}</p>
            )}
          </div>
        )}
      </div>

      {/* 数据存储说明 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 mb-2">
          <Database size={16} className="text-emerald-500" /> 数据存储
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">
          账单优先保存在<strong>你手机浏览器的本地数据库（IndexedDB）</strong>，离线可用；
          {user ? '登录后自动备份到云端，随时跨设备恢复。' : '注册账号后可自动备份到云端，跨设备同步。'}
        </p>
      </div>

      {/* 预算设置 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 mb-3">
          <Wallet size={16} className="text-emerald-500" /> 每月预算
        </div>
        <div className="flex gap-2">
          <div className="flex-1 flex items-center bg-gray-50 rounded-xl px-3">
            <span className="text-gray-400 text-sm">¥</span>
            <input
              type="number"
              inputMode="decimal"
              value={budget}
              onChange={e => setBudget(e.target.value)}
              placeholder="例如 3000"
              className="flex-1 bg-transparent outline-none text-sm py-2.5 px-2"
            />
          </div>
          <button
            onClick={save}
            className="px-5 rounded-xl bg-emerald-500 text-white text-sm font-medium active:scale-95 transition-transform"
          >
            {saved ? '已保存 ✓' : '保存'}
          </button>
        </div>
        <p className="text-[11px] text-gray-300 mt-2">设置后首页会显示预算剩余和使用进度（仅存于本机）</p>
      </div>

      {/* AI 服务状态 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <div className="text-sm font-semibold text-gray-800 mb-2">AI 服务状态</div>
        {login === null ? (
          <div className="text-sm text-gray-400">检查中…</div>
        ) : login.isLoggedIn ? (
          <div className="text-sm text-emerald-600 space-y-1">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={16} />
              AI 已就绪（{login.provider === 'ark' ? '火山方舟 Ark' : login.provider === 'deepseek' ? 'DeepSeek' : login.provider === 'codebuddy' ? 'CodeBuddy' : '已配置'}），识别与聊天可用
            </div>
            {login.apiKey && <div className="text-xs text-gray-400">API Key：{login.apiKey}</div>}
          </div>
        ) : (
          <div className="text-sm text-red-500">
            <div className="flex items-center gap-2"><XCircle size={16} /> AI 未启用</div>
            <p className="text-xs text-gray-500 mt-2 leading-relaxed font-medium">只需 2 步开启（一次性）：</p>
            <ol className="text-xs text-gray-500 mt-1.5 leading-relaxed list-decimal pl-4 space-y-1">
              <li>
                打开 <a className="text-emerald-600 underline" href="https://platform.deepseek.com/" target="_blank" rel="noreferrer">DeepSeek 开放平台</a>，
                在「API Keys」中<strong>创建一个 API Key</strong>。
              </li>
              <li>
                在项目根目录的 <code className="bg-gray-100 px-1 rounded">.env</code> 文件里加入一行：
                <code className="block bg-gray-50 text-[11px] mt-1 px-2 py-1 rounded break-all">DEEPSEEK_API_KEY=你复制的密钥</code>
                后重启服务（<code className="bg-gray-100 px-1 rounded">npm run dev</code>）即可。
              </li>
            </ol>
            <p className="text-[11px] text-gray-300 mt-2">配置前手动记账、统计照常可用；配置后 AI 识别 / AI 聊天立即生效。</p>
          </div>
        )}
      </div>

      {/* AI 后端地址（云端部署后填写） */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 mb-2">
          <Smartphone size={16} className="text-emerald-500" /> AI 后端地址
        </div>
        <p className="text-xs text-gray-400 leading-relaxed mb-3">
          这是本应用的<strong>云端后端地址</strong>：AI 识别、AI 助手、<strong>账号登录与云同步</strong>都走它。
          <br />
          用云端正式版时请填：
          <code className="block bg-gray-50 text-[11px] mt-1 px-2 py-1 rounded break-all">https://ai-ledger-end.pages.dev</code>
          <br />
          留空 = 走当前网页自带的同源后端（本页不是正式站时通常不可用）。
        </p>
        <div className="flex gap-2">
          <input
            value={backendUrl}
            onChange={e => setBackendUrl(e.target.value)}
            placeholder="https://ai-ledger-end.pages.dev"
            className="flex-1 bg-gray-50 rounded-xl px-3 py-2.5 text-sm outline-none"
          />
          <button
            onClick={saveBackend}
            className="px-5 rounded-xl bg-emerald-500 text-white text-sm font-medium active:scale-95 transition-transform"
          >
            {backendSaved ? '已保存 ✓' : '保存'}
          </button>
        </div>
        <p className="text-[11px] text-gray-300 mt-2">只填到域名，不要带 /api 或结尾斜杠。改完地址后需要重新登录一次。</p>
        <button
          onClick={useOfficialBackend}
          className="mt-2 text-[11px] text-emerald-600 active:opacity-70"
        >
          ▸ 一键填入正式后端地址（推荐）
        </button>
      </div>

      {/* 手机使用说明 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 mb-2">
          <Smartphone size={16} className="text-emerald-500" /> 在手机上使用
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">
          手机与电脑连同一 Wi-Fi，用浏览器访问
          <code className="bg-gray-100 px-1 rounded mx-1">http://电脑IP:3000</code>。
          <br />
          想要<strong>电脑关机后也能用</strong>，需两步：
        </p>
        <ol className="text-xs text-gray-500 mt-2 leading-relaxed list-decimal pl-4 space-y-1.5">
          <li>
            把本应用前端部署到<strong>带 HTTPS</strong> 的托管（如 CloudStudio / 腾讯云 COS+CDN / Vercel），
            用手机浏览器打开后「添加到主屏幕」安装为 App。这样电脑关机后 App 仍能离线打开、记账、看统计。
          </li>
          <li>
            在上面「AI 后端地址」填入<strong>腾讯云函数地址</strong>，AI 记账 / AI 助手即刻可在云端运行，不再依赖电脑。
          </li>
        </ol>
      </div>

      <p className="text-center text-[11px] text-gray-300 mt-8">AI 记账 · 数据保存在你自己的手机本地</p>
    </div>
  );
}
