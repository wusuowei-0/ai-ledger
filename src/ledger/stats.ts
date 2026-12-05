import type { LocalBill } from './db';

export function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function thisMonthStr(): string {
  return todayStr().slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthRange(month: string): { start: string; end: string } {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

export interface SummaryData {
  month: string;
  monthTotal: number;
  todayTotal: number;
  monthIncome: number;
  budget: number | null;
  budgetLeft: number | null;
  recentBills: LocalBill[];
}

/** 单一流向（支出或收入）的分析数据 */
export interface FlowStats {
  total: number;
  count: number;
  byCategory: Array<{ category: string; total: number; count: number }>;
  dailyTrend: Array<{ day: string; total: number }>;
  monthlyTrend: Array<{ month: string; total: number }>;
}

export interface StatsData {
  month: string;
  /** 支出分析（兼容旧字段） */
  monthTotal: number;
  monthIncome: number;
  byCategory: Array<{ category: string; total: number; count: number }>;
  dailyTrend: Array<{ day: string; total: number }>;
  monthlyTrend: Array<{ month: string; total: number }>;
  /** 收支两套完整分析，结构完全一致 */
  expense: FlowStats;
  income: FlowStats;
}

// 仅统计支出（income 不计入消费与预算）
function expenseOf(bills: LocalBill[], start: string, end: string): LocalBill[] {
  return bills.filter((b) => b.type !== 'income' && b.bill_date >= start && b.bill_date <= end);
}

function incomeOf(bills: LocalBill[], start: string, end: string): LocalBill[] {
  return bills.filter((b) => b.type === 'income' && b.bill_date >= start && b.bill_date <= end);
}

export function computeSummary(bills: LocalBill[], budget: number | null): SummaryData {
  const month = thisMonthStr();
  const { start, end } = monthRange(month);
  const monthBills = expenseOf(bills, start, end);
  const monthTotal = monthBills.reduce((s, b) => s + b.amount, 0);
  const monthIncome = incomeOf(bills, start, end).reduce((s, b) => s + b.amount, 0);
  const today = todayStr();
  const todayTotal = bills.filter((b) => b.type !== 'income' && b.bill_date === today).reduce((s, b) => s + b.amount, 0);
  const recentBills = [...bills]
    .sort((a, b) => {
      if (a.bill_date !== b.bill_date) return a.bill_date < b.bill_date ? 1 : -1;
      return (b.created_at || '').localeCompare(a.created_at || '');
    })
    .slice(0, 10);
  return {
    month,
    monthTotal,
    todayTotal,
    monthIncome,
    budget,
    budgetLeft: budget != null ? budget - monthTotal : null,
    recentBills,
  };
}

export function computeStats(bills: LocalBill[], month: string): StatsData {
  const flow = (type: 'expense' | 'income'): FlowStats => {
    const { start, end } = monthRange(month);
    const list = type === 'income' ? incomeOf(bills, start, end) : expenseOf(bills, start, end);

    const catMap = new Map<string, { total: number; count: number }>();
    for (const b of list) {
      const cur = catMap.get(b.category) || { total: 0, count: 0 };
      cur.total += b.amount;
      cur.count += 1;
      catMap.set(b.category, cur);
    }
    const byCategory = [...catMap.entries()]
      .map(([category, { total, count }]) => ({ category, total, count }))
      .sort((a, b) => b.total - a.total);

    const [y, m] = month.split('-').map(Number);
    const days = new Date(y, m, 0).getDate();
    const dayTotals = new Array(days).fill(0);
    for (const b of list) {
      const d = Number(b.bill_date.slice(8, 10));
      if (d >= 1 && d <= days) dayTotals[d - 1] += b.amount;
    }
    const dailyTrend = dayTotals.map((total, i) => ({
      day: `${month}-${String(i + 1).padStart(2, '0')}`,
      total,
    }));

    const monthlyTrend: Array<{ month: string; total: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const mm = shiftMonth(month, -i);
      const r = monthRange(mm);
      const src = type === 'income' ? incomeOf(bills, r.start, r.end) : expenseOf(bills, r.start, r.end);
      monthlyTrend.push({ month: mm, total: src.reduce((s, b) => s + b.amount, 0) });
    }

    return { total: list.reduce((s, b) => s + b.amount, 0), count: list.length, byCategory, dailyTrend, monthlyTrend };
  };

  const expense = flow('expense');
  const income = flow('income');

  return {
    month,
    monthTotal: expense.total,
    monthIncome: income.total,
    byCategory: expense.byCategory,
    dailyTrend: expense.dailyTrend,
    monthlyTrend: expense.monthlyTrend,
    expense,
    income,
  };
}

// 给 AI 消费的账单数据上下文（基于本地账单，不再依赖后端数据库）
export function buildLedgerContext(bills: LocalBill[], budget: number | null): string {
  const month = thisMonthStr();
  const { start, end } = monthRange(month);
  const monthBills = expenseOf(bills, start, end);
  const monthTotal = monthBills.reduce((s, b) => s + b.amount, 0);
  const monthIncome = incomeOf(bills, start, end).reduce((s, b) => s + b.amount, 0);
  const today = todayStr();
  const todayTotal = bills.filter((b) => b.type !== 'income' && b.bill_date === today).reduce((s, b) => s + b.amount, 0);

  const byCategory = new Map<string, { total: number; count: number }>();
  for (const b of monthBills) {
    const cur = byCategory.get(b.category) || { total: 0, count: 0 };
    cur.total += b.amount;
    cur.count += 1;
    byCategory.set(b.category, cur);
  }

  const monthlyTrend: Array<{ month: string; total: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const mm = shiftMonth(month, -i);
    const r = monthRange(mm);
    const t = expenseOf(bills, r.start, r.end).reduce((s, b) => s + b.amount, 0);
    monthlyTrend.push({ month: mm, total: t });
  }

  const recent = [...bills]
    .sort((a, b) => {
      if (a.bill_date !== b.bill_date) return a.bill_date < b.bill_date ? 1 : -1;
      return (b.created_at || '').localeCompare(a.created_at || '');
    })
    .slice(0, 120);

  return [
    `今天日期：${today}`,
    `本月（${month}）总支出：¥${monthTotal.toFixed(2)}`,
    `本月收入：¥${monthIncome.toFixed(2)}`,
    `今日支出：¥${todayTotal.toFixed(2)}`,
    budget ? `每月预算：¥${budget}，本月剩余：¥${(budget - monthTotal).toFixed(2)}` : '用户尚未设置预算',
    `本月分类统计：${JSON.stringify([...byCategory.entries()].map(([category, v]) => ({ 类别: category, 金额: v.total, 笔数: v.count })))}`,
    `近6个月支出趋势：${JSON.stringify(monthlyTrend)}`,
    `最近账单明细（最多120条，含收入和支出）：${JSON.stringify(
      recent.map((b) => ({ 日期: b.bill_date, 金额: b.amount, 类别: b.category, 商家: b.merchant, 备注: b.note, 类型: b.type })),
    )}`,
  ].join('\n');
}
