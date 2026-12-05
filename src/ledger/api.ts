import type { Bill, ParsedBill, Summary, Stats } from './types';

// ============ 可配置的 AI 后端地址 ============
// 默认空 → 走同源（AI 代理已内置在 Pages 的 _worker.js，随网页一起部署）
// 如需指向其他后端（如本地 server、腾讯云函数），可在 App 设置里覆盖。
// 账单数据始终存在用户手机本地（IndexedDB），后端只转发 AI 请求。
const BACKEND_KEY = 'ai_backend_url';

export function getApiBase(): string {
  try {
    return (localStorage.getItem(BACKEND_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setApiBase(v: string): void {
  try {
    const val = (v || '').trim().replace(/\/+$/, '');
    if (val) localStorage.setItem(BACKEND_KEY, val);
    else localStorage.removeItem(BACKEND_KEY);
  } catch {
    /* ignore */
  }
}

export function apiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

async function jsonFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `请求失败 (${res.status})`);
  return data as T;
}

export const api = {
  getSummary: () => jsonFetch<Summary>('/api/ledger/summary'),
  getStats: (month?: string) => jsonFetch<Stats>(`/api/ledger/stats${month ? `?month=${month}` : ''}`),
  getBills: (month?: string) => jsonFetch<{ bills: Bill[] }>(`/api/ledger/bills${month ? `?month=${month}` : ''}`),
  createBill: (bill: Partial<Bill>) =>
    jsonFetch<{ bill: Bill }>('/api/ledger/bills', { method: 'POST', body: JSON.stringify(bill) }),
  updateBill: (id: string, updates: Partial<Bill>) =>
    jsonFetch<{ success: boolean }>(`/api/ledger/bills/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteBill: (id: string) => jsonFetch<{ success: boolean }>(`/api/ledger/bills/${id}`, { method: 'DELETE' }),
  getSettings: () => jsonFetch<{ monthly_budget: string | null }>('/api/ledger/settings'),
  saveSettings: (monthly_budget: string) =>
    jsonFetch<{ success: boolean }>('/api/ledger/settings', { method: 'POST', body: JSON.stringify({ monthly_budget }) }),
  aiParse: (payload: { text?: string; image?: string; images?: string[] }) =>
    jsonFetch<{ parsed: ParsedBill }>('/api/ledger/ai/parse', { method: 'POST', body: JSON.stringify(payload) }),
  /** 批量识别：返回多条草稿（旧后端不支持时返回 null，调用方自行降级）；支持一次传多张图片 */
  aiParseMulti: async (payload: { text?: string; image?: string; images?: string[] }): Promise<{ parsed: ParsedBill[] } | null> => {
    try {
      return await jsonFetch<{ parsed: ParsedBill[] }>('/api/ledger/ai/parse-multi', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (e: any) {
      // 404 = 后端还没有批量接口（旧版本 Worker），降级到单条接口
      if (e?.message?.includes('404')) return null;
      throw e;
    }
  },
};

/** AI 聊天（SSE 流式），onText 逐段回调 */
export async function aiChatStream(
  message: string,
  history: Array<{ role: string; content: string }>,
  onText: (chunk: string) => void,
  ledgerContext?: string,
): Promise<void> {
  const res = await fetch(apiUrl('/api/ledger/ai/chat'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history, ledgerContext }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any)?.error || 'AI 请求失败');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try {
        const evt = JSON.parse(line.slice(6));
        if (evt.type === 'text') onText(evt.content);
        else if (evt.type === 'error') throw new Error(evt.message);
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) throw e;
      }
    }
  }
}
