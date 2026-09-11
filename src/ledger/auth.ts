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
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  },

  getUsername(): string {
    try {
      return localStorage.getItem(USER_KEY) || '';
    } catch {
      return '';
    }
  },

  isLoggedIn(): boolean {
    return !!this.getToken();
  },

  saveSession(token: string, username: string): void {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, username);
    } catch {
      /* ignore */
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

  async register(username: string, password: string): Promise<void> {
    const res = await fetch(apiUrl('/api/auth/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || '注册失败');
    this.saveSession((data as any).token, (data as any).username);
  },

  async login(username: string, password: string): Promise<void> {
    const res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || '登录失败');
    this.saveSession((data as any).token, (data as any).username);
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

/** 完整同步：先推送本地全部账单+删除记录 → 再拉取云端合并到本地 */
export async function syncAll(): Promise<SyncResult> {
  const token = auth.getToken();
  if (!token) throw new Error('未登录');

  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const result: SyncResult = { pushed: 0, pulled: 0, deleted: 0 };

  // 1. 推送本地全量账单
  const localBills = await localDb.getAllBills();
  if (localBills.length > 0) {
    const pushRes = await fetch(apiUrl('/api/sync/push'), {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ bills: localBills.slice(0, 500) }),
    });
    const pushData = await pushRes.json().catch(() => ({}));
    if (!pushRes.ok) throw new Error((pushData as any)?.error || '推送失败');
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
    if (delRes.ok) {
      result.deleted = pendingDeletes.length;
      await localDb.clearPendingDeletes();
    }
  }

  // 3. 拉取云端全量，合并到本地
  const pullRes = await fetch(apiUrl('/api/sync/pull'), { headers: authHeaders });
  const pullData = await pullRes.json().catch(() => ({}));
  if (!pullRes.ok) throw new Error((pullData as any)?.error || '拉取失败');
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

/** 自动同步（已登录且网络可用时才执行），静默失败不打扰用户 */
export function autoSync(onDone?: (r: SyncResult) => void): void {
  if (!auth.isLoggedIn()) return;
  syncAll()
    .then((r) => onDone?.(r))
    .catch(() => {
      /* 离线或服务器忙，下次再同步 */
    });
}
