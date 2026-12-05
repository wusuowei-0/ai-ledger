// 本地数据层：账单与设置的主数据存 IndexedDB（离线可用、不登录也完整可用）
// 登录后由 auth.ts 的 syncOnce() 与云端 D1 做备份同步：推本地全量 + 上报删除 + 拉云端合并
import type { ChatMsg } from './types';

const DB_NAME = 'ai-ledger-db';
const DB_VERSION = 3;
const BILL_STORE = 'bills';
const SETTING_STORE = 'settings';
const CHAT_STORE = 'chat_messages';
const CONV_STORE = 'chat_conversations';

/** 一次 AI 对话（会话）：像聊天软件的会话列表，每个会话有自己的消息 */
export interface Conversation {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
}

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
        const store = db.createObjectStore(CHAT_STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('conv_id', 'conv_id');
      } else {
        // 老库升级：给消息表加上按会话查询的索引
        const tx = (req.transaction as IDBTransaction) || null;
        const store = tx ? tx.objectStore(CHAT_STORE) : null;
        if (store && !store.indexNames.contains('conv_id')) {
          store.createIndex('conv_id', 'conv_id');
        }
      }
      if (!db.objectStoreNames.contains(CONV_STORE)) {
        const store = db.createObjectStore(CONV_STORE, { keyPath: 'id' });
        store.createIndex('updated_at', 'updated_at');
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

  // ===== AI 对话：会话列表 + 每个会话的消息 =====
  /** 会话列表（按最近活跃排序）。老版本遗留的聊天记录会被整理成一个「之前的对话」，不丢数据 */
  async getConversations(): Promise<Conversation[]> {
    const db = await openDB();
    const tx = db.transaction(CONV_STORE, 'readonly');
    let list = (await reqAsync(tx.objectStore(CONV_STORE).getAll() as IDBRequest<Conversation[]>)) || [];

    if (!list.length) {
      const mtx = db.transaction(CHAT_STORE, 'readonly');
      const legacy = (await reqAsync(mtx.objectStore(CHAT_STORE).getAll() as IDBRequest<any[]>)) || [];
      const orphans = legacy.filter(r => !r.conv_id);
      if (orphans.length) {
        const conv: Conversation = {
          id: uuid(),
          title: '之前的对话',
          created_at: orphans[0]?.ts || Date.now(),
          updated_at: orphans[orphans.length - 1]?.ts || Date.now(),
        };
        const wtx = db.transaction([CONV_STORE, CHAT_STORE], 'readwrite');
        await reqAsync(wtx.objectStore(CONV_STORE).put(conv));
        const msgStore = wtx.objectStore(CHAT_STORE);
        for (const m of orphans) {
          await reqAsync(msgStore.put({ ...m, conv_id: conv.id }));
        }
        list = [conv];
      }
    }
    db.close();
    return list.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  },

  async createConversation(title: string): Promise<Conversation> {
    const now = Date.now();
    const conv: Conversation = { id: uuid(), title: title.slice(0, 30) || '新对话', created_at: now, updated_at: now };
    const db = await openDB();
    const tx = db.transaction(CONV_STORE, 'readwrite');
    await reqAsync(tx.objectStore(CONV_STORE).put(conv));
    db.close();
    return conv;
  },

  /** 更新会话活跃时间（首次发消息时顺便把标题定为第一句话） */
  async touchConversation(id: string, title?: string): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(CONV_STORE, 'readwrite');
    const store = tx.objectStore(CONV_STORE);
    const conv = await reqAsync(store.get(id) as IDBRequest<Conversation | undefined>);
    if (conv) {
      await reqAsync(store.put({ ...conv, title: title ? title.slice(0, 30) : conv.title, updated_at: Date.now() }));
    }
    db.close();
  },

  async deleteConversation(id: string): Promise<void> {
    const db = await openDB();
    const tx = db.transaction([CONV_STORE, CHAT_STORE], 'readwrite');
    await reqAsync(tx.objectStore(CONV_STORE).delete(id));
    const msgs = (await reqAsync(tx.objectStore(CHAT_STORE).getAll() as IDBRequest<any[]>)) || [];
    const msgStore = tx.objectStore(CHAT_STORE);
    for (const m of msgs.filter(r => r.conv_id === id)) {
      await reqAsync(msgStore.delete(m.id));
    }
    db.close();
  },

  /** 某个会话的全部消息（按时间正序） */
  async getChatMessages(convId: string): Promise<ChatMsg[]> {
    const db = await openDB();
    const tx = db.transaction(CHAT_STORE, 'readonly');
    const all = (await reqAsync(tx.objectStore(CHAT_STORE).getAll() as IDBRequest<any[]>)) || [];
    db.close();
    return all
      .filter(r => r.conv_id === convId)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
      .map(r => ({ role: r.role, content: r.content }));
  },

  async addChatMessage(convId: string, msg: ChatMsg): Promise<void> {
    const db = await openDB();
    const tx = db.transaction(CHAT_STORE, 'readwrite');
    await reqAsync(tx.objectStore(CHAT_STORE).put({ ...msg, conv_id: convId, ts: Date.now() }));
    db.close();
  },

  /** 清空某个会话（连会话本身一起删掉） */
  async clearChat(convId: string): Promise<void> {
    await this.deleteConversation(convId);
  },
};
