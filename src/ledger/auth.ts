// 账号认证 + 账单云同步
// 登录后：本地 IndexedDB 为主（离线可用），云端 D1 做备份与跨设备同步
import { apiUrl } from './api';
import { localDb, type LocalBill } from './db';

const TOKEN_KEY = 'ai_auth_token';
const USER_KEY = 'ai_auth_user';

export interface SyncResult {
  pushed: number;
  pulled: number;
  deleted: number;
}

export const auth = {
  getToken(): string {
    try {
      const t = localStorage.getItem(TOKEN_KEY) || '';
      // 历史脏数据兜底：之前后端地址没配好时，可能存进过字符串 "undefined"/"null"
      if (!t || t === 'undefined' || t === 'null') {
        if (t) localStorage.removeItem(TOKEN_KEY);
        return '';
      }
      return t;
    } catch {
      return '';
    }
  },

  getUsername(): string {
    try {
      const u = localStorage.getItem(USER_KEY) || '';
      return u === 'undefined' || u === 'null' ? '' : u;
    } catch {
      return '';
    }
  },

  isLoggedIn(): boolean {
    return !!this.getToken();
  },

  saveSession(token: string, username: string): void {
    try {
      if (!token || token === 'undefined' || token === 'null') {
        throw new Error('后端未返回登录令牌');
      }
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, username || '');
    } catch (e) {
      throw e instanceof Error ? e : new Error('保存登录状态失败');
    }
  },

  clearSession(): void {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      /* ignore */
    }
  },

  /** 校验本地令牌在云端是否仍然有效；无效则清掉本地登录态 */
  async verify(): Promise<{ ok: boolean; username?: string }> {
    const token = this.getToken();
    if (!token) return { ok: false };
    try {
      // 加时间戳防止任何层级的缓存（HTTP/Service Worker）返回旧响应
      const res = await fetch(`${apiUrl('/api/auth/me')}?t=${Date.now()}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        this.clearSession();
        return { ok: false };
      }
      const data = await res.json().catch(() => ({}));
      return { ok: true, username: (data as any)?.username || this.getUsername() };
    } catch {
      // 网络问题不算登录失效，保持现状
      return { ok: true, username: this.getUsername() };
    }
  },

  async register(username: string, password: string): Promise<void> {
    const res = await fetch(apiUrl('/api/auth/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || '注册失败');
    const token = (data as any)?.token;
    if (!token) throw new Error('没有拿到登录令牌：请先在上面「AI 后端地址」填好后端地址并保存，再重试');
    this.saveSession(token, (data as any).username || username);
  },

  async login(username: string, password: string): Promise<void> {
    const res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || '登录失败');
    const token = (data as any)?.token;
    if (!token) throw new Error('没有拿到登录令牌：请先在上面「AI 后端地址」填好后端地址并保存，再重试');
    this.saveSession(token, (data as any).username || username);
  },

  async logout(): Promise<void> {
    const token = this.getToken();
    if (token) {
      fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    this.clearSession();
  },
};

/** 单次同步：先推送本地全部账单+删除记录 → 再拉取云端合并到本地 */
async function syncOnce(opts?: { keepSessionOnAuthFail?: boolean }): Promise<SyncResult> {
  const token = auth.getToken();
  if (!token) throw new Error('尚未登录或登录已失效，请重新登录后再同步');

  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const result: SyncResult = { pushed: 0, pulled: 0, deleted: 0 };

  // 云端不认这个令牌 → 默认清掉本地登录态（避免"界面已登录、云端说未登录"的死循环）
  const handleAuthFail = (status: number, msg?: string): never => {
    if (status === 401) {
      if (opts?.keepSessionOnAuthFail) {
        // 刚登录成功的令牌理论上不可能失效：保留登录态，只报同步失败
        throw new Error('服务器拒绝了这次同步（401），请稍后重试');
      }
      auth.clearSession();
      throw new Error('登录状态已失效，请退出后重新登录一次');
    }
    throw new Error(msg || `同步失败 (${status})`);
  };

  // 1. 推送本地全量账单
  const localBills = await localDb.getAllBills();
  if (localBills.length > 0) {
    const pushRes = await fetch(apiUrl('/api/sync/push'), {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ bills: localBills.slice(0, 500) }),
    });
    const pushData = await pushRes.json().catch(() => ({}));
    if (!pushRes.ok) handleAuthFail(pushRes.status, (pushData as any)?.error);
    result.pushed = (pushData as any).saved || 0;
  }

  // 2. 上报删除记录（软删除标记，其他设备拉取时会同步删除）
  const pendingDeletes = await localDb.getPendingDeletes();
  if (pendingDeletes.length > 0) {
    const delRes = await fetch(apiUrl('/api/sync/delete'), {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ids: pendingDeletes }),
    });
    if (delRes.status === 401) handleAuthFail(401);
    if (delRes.ok) {
      result.deleted = pendingDeletes.length;
      await localDb.clearPendingDeletes();
    }
  }

  // 3. 拉取云端全量，合并到本地（加时间戳防缓存）
  const pullRes = await fetch(`${apiUrl('/api/sync/pull')}?t=${Date.now()}`, { headers: authHeaders });
  const pullData = await pullRes.json().catch(() => ({}));
  if (!pullRes.ok) handleAuthFail(pullRes.status, (pullData as any)?.error);
  const cloudBills: Array<LocalBill & { deleted?: number }> = (pullData as any).bills || [];

  for (const b of cloudBills) {
    if (b.deleted) {
      await localDb.removeBillSilently(b.id); // 云端已删 → 本地也删（静默，不再记录 pending）
    } else {
      await localDb.addBill(b); // addBill 内部是 put，存在即覆盖，不存在即新增
      result.pulled++;
    }
  }

  return result;
}

/**
 * 完整同步（带自动重试）：
 * 刚登录成功的令牌被 401 拒绝，几乎都是瞬时问题（旧 Service Worker 缓存了旧的
 * 401 响应、或云端数据库读写延迟），所以先等 1.2 秒自动重试一次再下结论，
 * 避免用户"刚登录就被要求重新登录"的死循环。
 */
export async function syncAll(opts?: { keepSessionOnAuthFail?: boolean }): Promise<SyncResult> {
  try {
    return await syncOnce(opts);
  } catch (e: any) {
    const msg = String(e?.message || '');
    if (msg.includes('401') || msg.includes('登录状态已失效')) {
      await new Promise((r) => setTimeout(r, 1200));
      // 重试时不再保留登录态：两次都被拒，说明令牌真的无效了
      return await syncOnce({ keepSessionOnAuthFail: false });
    }
    throw e;
  }
}

/** 自动同步（已登录且网络可用时才执行），静默失败不打扰用户 */
export function autoSync(onDone?: (r: SyncResult) => void): void {
  if (!auth.isLoggedIn()) return;
  syncAll()
    .then((r) => onDone?.(r))
    .catch(() => {
      /* 离线或服务器忙，下次再同步 */
    });
}
