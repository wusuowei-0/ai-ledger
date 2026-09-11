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

export interface ParsedBill {
  type: 'expense' | 'income';
  amount: number;
  category: string;
  merchant: string | null;
  note: string | null;
  bill_date: string;
  confidence: string;
}

export interface Summary {
  month: string;
  monthTotal: number;
  todayTotal: number;
  budget: number | null;
  budgetLeft: number | null;
  recentBills: Bill[];
}

export interface Stats {
  month: string;
  monthTotal: number;
  byCategory: Array<{ category: string; total: number; count: number }>;
  dailyTrend: Array<{ day: string; total: number }>;
  monthlyTrend: Array<{ month: string; total: number }>;
}

export interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
}

export const CATEGORIES = ['餐饮', '购物', '交通', '娱乐', '居住', '医疗', '教育', '通讯', '人情', '其他'];
export const INCOME_CATEGORIES = ['工资', '奖金', '转账', '退款', '理财收益', '红包', '其他收入'];

export const CATEGORY_META: Record<string, { emoji: string; color: string }> = {
  餐饮: { emoji: '🍜', color: '#f97316' },
  购物: { emoji: '🛍️', color: '#ec4899' },
  交通: { emoji: '🚕', color: '#3b82f6' },
  娱乐: { emoji: '🎮', color: '#8b5cf6' },
  居住: { emoji: '🏠', color: '#14b8a6' },
  医疗: { emoji: '💊', color: '#ef4444' },
  教育: { emoji: '📚', color: '#6366f1' },
  通讯: { emoji: '📱', color: '#0ea5e9' },
  人情: { emoji: '🧧', color: '#f43f5e' },
  其他: { emoji: '📦', color: '#94a3b8' },
  // 收入类别
  工资: { emoji: '💰', color: '#22c55e' },
  奖金: { emoji: '🎁', color: '#16a34a' },
  转账: { emoji: '🔄', color: '#0891b2' },
  退款: { emoji: '↩️', color: '#65a30d' },
  理财收益: { emoji: '📈', color: '#15803d' },
  红包: { emoji: '🧧', color: '#dc2626' },
  其他收入: { emoji: '💵', color: '#10b981' },
};

export function categoriesOf(type: 'expense' | 'income'): string[] {
  return type === 'income' ? INCOME_CATEGORIES : CATEGORIES;
}

export function catMeta(category: string) {
  return CATEGORY_META[category] || CATEGORY_META['其他'];
}

export function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
