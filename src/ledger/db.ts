// 本地数据层：账单与设置全部存手机 IndexedDB，离线可用、不上传云端
import type { ChatMsg } from './types';

const DB_NAME = 'ai-ledger-db';
const DB_VERSION = 2;
const BILL_STORE = 'bills';
const SETTING_STORE = 'settings';
const CHAT_STORE = 'chat_messages';

// crypto.randomUUID 需要 secure context（局域网 http 下不可用），自实现 uuid v4
function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BILL_STORE)) {
        const store = db.createObjectStore(BILL_STORE, { keyPath: 'id' });
        store.createIndex('bill_date', 'bill_date');
        store.createIndex('created_at', 'created_at');
      }
      if (!db.objectStoreNames.contains(SETTING_STORE)) {
        db.createObjectStore(SETTING_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(CHAT_STORE)) {
        db.createObjectStore(CHAT_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function reqAsync<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface LocalBill {
  id: string;
  type: 'expense' | 'income';
  amount: number;
  category: string;
  merchant: string | null;
  note: string | null;
  bill_date: string;
  source: string;
  created_at: string;
}

export const localDb = {
  async getAllBills(): Promise<LocalBill[]> {
    const db = await openDB();
    const tx = db.transaction(BILL_STORE, 'readonly');
    const all = await reqAsync(tx.objectStore(BILL_STORE).getAll() as IDBRequest<LocalBill[]>);
    db.close();
    return all.sort((a, b) => {
      if (a.bill_date !== b.bill_date) return a.bill_date < b.bill_date ? 1 : -1;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  },

  async addBill(bill: Omit<LocalBill, 'id' | 'created_at'> & { id?: string; created_at?: string }): Promise<LocalBill> {
    const full: LocalBill = {
      id: bill.id || uuid(),
      created_at: bill.created_at || new Date().toISOString(),
      type: bill.type,
      amount: bill.amount,
      category: bill.category,
      merchant: bill.merchant ?? null,
      note: bill.note ?? null,
      bill_date: bill.bill_date,
      source: bill.source,
    };
    const db = await openDB();
    const tx = db.transaction(BILL_STORE, 'readwrite');
    await reqAsync(tx.objectStore(BILL_STORE).put(full));
    db.close();
    return full;
  },

  async updateBill(id: string, updates: Partial<LocalBill>): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(BILL_STORE, 'readwrite');
    const store = tx.objectStore(BILL_STORE);
    const existing = await reqAsync(store.get(id) as IDBRequest<LocalBill | undefined>);
    if (existing) await reqAsync(store.put({ ...existing, ...updates }));
    db.close();
  },

  async deleteBill(id: string): Promise<void> {
    await this.removeBillSilently(id);
    // 记录待同步删除（登录云同步时上报，防止其他设备"复活"已删账单）
    await this.appendPendingDelete(id);
  },

  /** 纯删除（云端同步下来的删除，不需要再记录 pending） */
  async removeBillSilently(id: string): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(BILL_STORE, 'readwrite');
    await reqAsync(tx.objectStore(BILL_STORE).delete(id));
    db.close();
  },

  // ===== 云同步：待删除账单记录 =====
  async getPendingDeletes(): Promise<string[]> {
    const db = await openDB();
    const tx = db.transaction(SETTING_STORE, 'readonly');
    const rec = await reqAsync(
      tx.objectStore(SETTING_STORE).get('pending_deletes') as IDBRequest<{ key: string; ids: string[] } | undefined>,
    );
    db.close();
    return rec?.ids || [];
  },

  async appendPendingDelete(id: string): Promise<void> {
    const ids = await this.getPendingDeletes();
    if (!ids.includes(id)) {
      const db = await openDB();
      const tx = db.transaction(SETTING_STORE, 'readwrite');
      await reqAsync(tx.objectStore(SETTING_STORE).put({ key: 'pending_deletes', ids: [...ids, id] }));
      db.close();
    }
  },

  async clearPendingDeletes(): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(SETTING_STORE, 'readwrite');
    await reqAsync(tx.objectStore(SETTING_STORE).put({ key: 'pending_deletes', ids: [] }));
    db.close();
  },

  async getSettings(): Promise<{ monthly_budget: number | null }> {
    const db = await openDB();
    const tx = db.transaction(SETTING_STORE, 'readonly');
    const rec = await reqAsync(
      tx.objectStore(SETTING_STORE).get('settings') as IDBRequest<{ key: string; monthly_budget: number | null } | undefined>,
    );
    db.close();
    return { monthly_budget: rec?.monthly_budget ?? null };
  },

  async saveSettings(monthly_budget: number | null): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(SETTING_STORE, 'readwrite');
    await reqAsync(tx.objectStore(SETTING_STORE).put({ key: 'settings', monthly_budget }));
    db.close();
  },

  // ===== 聊天历史（AI 助手对话记录持久化） =====
  async getChatMessages(): Promise<ChatMsg[]> {
    const db = await openDB();
    const tx = db.transaction(CHAT_STORE, 'readonly');
    const all = await reqAsync(tx.objectStore(CHAT_STORE).getAll() as IDBRequest<any[]>);
    db.close();
    return (all || []).map(r => ({ role: r.role, content: r.content }));
  },

  async addChatMessage(msg: ChatMsg): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(CHAT_STORE, 'readwrite');
    await reqAsync(tx.objectStore(CHAT_STORE).put({ ...msg, ts: Date.now() }));
    db.close();
  },

  async clearChat(): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(CHAT_STORE, 'readwrite');
    await reqAsync(tx.objectStore(CHAT_STORE).clear());
    db.close();
  },
};
