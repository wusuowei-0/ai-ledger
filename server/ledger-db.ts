/**
 * 记账数据库模块
 * 账单表 + 设置表（预算等）
 */
import db from './db.js';

// 初始化记账相关表
db.exec(`
  -- 账单表
  CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income')),
    amount REAL NOT NULL,
    category TEXT NOT NULL,
    merchant TEXT,
    note TEXT,
    bill_date TEXT NOT NULL,      -- YYYY-MM-DD
    source TEXT DEFAULT 'manual', -- manual | ai_text | ai_image
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bills_date ON bills(bill_date);

  -- 设置表（key-value）
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export interface Bill {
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

// ============= 账单操作 =============

export function createBill(bill: Bill): Bill {
  const stmt = db.prepare(`
    INSERT INTO bills (id, type, amount, category, merchant, note, bill_date, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(bill.id, bill.type, bill.amount, bill.category, bill.merchant, bill.note, bill.bill_date, bill.source, bill.created_at);
  return bill;
}

export function updateBill(id: string, updates: Partial<Omit<Bill, 'id' | 'created_at'>>): boolean {
  const allowed = ['type', 'amount', 'category', 'merchant', 'note', 'bill_date', 'source'] as const;
  const fields: string[] = [];
  const values: any[] = [];
  for (const key of allowed) {
    if ((updates as any)[key] !== undefined) {
      fields.push(`${key} = ?`);
      values.push((updates as any)[key]);
    }
  }
  if (fields.length === 0) return false;
  values.push(id);
  const stmt = db.prepare(`UPDATE bills SET ${fields.join(', ')} WHERE id = ?`);
  return stmt.run(...values).changes > 0;
}

export function deleteBill(id: string): boolean {
  return db.prepare('DELETE FROM bills WHERE id = ?').run(id).changes > 0;
}

export function getBill(id: string): Bill | undefined {
  return db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as Bill | undefined;
}

// 按月获取账单（month: YYYY-MM），不传则全部
export function getBills(month?: string, limit?: number): Bill[] {
  if (month) {
    const sql = `SELECT * FROM bills WHERE bill_date LIKE ? ORDER BY bill_date DESC, created_at DESC ${limit ? 'LIMIT ' + limit : ''}`;
    return db.prepare(sql).all(`${month}%`) as Bill[];
  }
  const sql = `SELECT * FROM bills ORDER BY bill_date DESC, created_at DESC ${limit ? 'LIMIT ' + limit : ''}`;
  return db.prepare(sql).all() as Bill[];
}

// ============= 统计 =============

export function getTotalByRange(start: string, end: string, type = 'expense'): number {
  const row = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM bills WHERE type = ? AND bill_date >= ? AND bill_date <= ?'
  ).get(type, start, end) as { total: number };
  return row.total;
}

export function getCategoryStats(month: string, type = 'expense'): Array<{ category: string; total: number; count: number }> {
  return db.prepare(`
    SELECT category, SUM(amount) AS total, COUNT(*) AS count
    FROM bills WHERE type = ? AND bill_date LIKE ?
    GROUP BY category ORDER BY total DESC
  `).all(type, `${month}%`) as Array<{ category: string; total: number; count: number }>;
}

export function getDailyTrend(start: string, end: string, type = 'expense'): Array<{ day: string; total: number }> {
  return db.prepare(`
    SELECT bill_date AS day, SUM(amount) AS total
    FROM bills WHERE type = ? AND bill_date >= ? AND bill_date <= ?
    GROUP BY bill_date ORDER BY bill_date ASC
  `).all(type, start, end) as Array<{ day: string; total: number }>;
}

export function getMonthlyTrend(limitMonths = 6): Array<{ month: string; total: number }> {
  return db.prepare(`
    SELECT substr(bill_date, 1, 7) AS month, SUM(amount) AS total
    FROM bills WHERE type = 'expense'
    GROUP BY month ORDER BY month DESC LIMIT ?
  `).all(limitMonths) as Array<{ month: string; total: number }>;
}

// ============= 设置 =============

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
