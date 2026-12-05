import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { localDb, type LocalBill } from '../db';
import { computeSummary } from '../stats';
import { fmtMoney } from '../types';
import { BillItem } from '../components/BillItem';

export function HomePage() {
  const navigate = useNavigate();
  const [bills, setBills] = useState<LocalBill[]>([]);
  const [budget, setBudget] = useState<number | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [b, s] = await Promise.all([localDb.getAllBills(), localDb.getSettings()]);
      setBills(b);
      setBudget(s.monthly_budget);
    } catch (e: any) {
      setError(e.message || '读取本地数据失败');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const summary = useMemo(() => computeSummary(bills, budget), [bills, budget]);

  // 账单列表的收支筛选：默认看支出，可切到收入
  const [listFlow, setListFlow] = useState<'expense' | 'income'>('expense');
  const listBills = useMemo(() => {
    const arr = bills.filter(b => (listFlow === 'income' ? b.type === 'income' : b.type !== 'income'));
    arr.sort((a, b) => {
      if (a.bill_date !== b.bill_date) return a.bill_date < b.bill_date ? 1 : -1;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
    return arr.slice(0, 20);
  }, [bills, listFlow]);
  const flowLabel = listFlow === 'income' ? '收入' : '支出';
  const flowCounts = useMemo(
    () => ({
      expense: bills.filter(b => b.type !== 'income').length,
      income: bills.filter(b => b.type === 'income').length,
    }),
    [bills],
  );

  const handleDelete = async (id: string) => {
    if (!window.confirm('删除这笔账单？')) return;
    await localDb.deleteBill(id);
    load();
  };

  const handleEdit = (id: string) => {
    navigate(`/edit/${id}`);
  };

  const budgetPercent =
    summary.budget && summary.budget > 0
      ? Math.min(100, (summary.monthTotal / summary.budget) * 100)
      : null;

  return (
    <div className="pb-24">
      {/* 顶部月度卡片 */}
      <div className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white px-5 pt-12 pb-8 rounded-b-[2rem]">
        <div className="max-w-md mx-auto">
          <div className="text-emerald-100 text-sm">本月支出（{summary.month}）</div>
          <div className="text-4xl font-bold mt-1 tracking-tight">
            ¥{fmtMoney(summary.monthTotal)}
          </div>
          <div className="flex gap-6 mt-4 text-sm">
            <div>
              <span className="text-emerald-100">今日支出 </span>
              <span className="font-semibold">¥{fmtMoney(summary.todayTotal)}</span>
            </div>
            <div>
              <span className="text-emerald-100">本月收入 </span>
              <span className="font-semibold">¥{fmtMoney(summary.monthIncome)}</span>
            </div>
            <div>
              <span className="text-emerald-100">结余 </span>
              <span className="font-semibold">
                {summary.monthIncome - summary.monthTotal >= 0 ? '+' : '−'}¥
                {fmtMoney(Math.abs(summary.monthIncome - summary.monthTotal))}
              </span>
            </div>
            <div>
              <span className="text-emerald-100">预算剩余 </span>
              <span className="font-semibold">
                {summary.budgetLeft !== null && summary.budgetLeft !== undefined
                  ? `¥${fmtMoney(summary.budgetLeft)}`
                  : '未设置'}
              </span>
            </div>
          </div>
          {budgetPercent !== null && (
            <div className="mt-3">
              <div className="h-1.5 bg-white/25 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${budgetPercent > 90 ? 'bg-red-300' : 'bg-white'}`}
                  style={{ width: `${budgetPercent}%` }}
                />
              </div>
              <div className="text-[11px] text-emerald-100 mt-1">已用 {budgetPercent.toFixed(0)}%</div>
            </div>
          )}
        </div>
      </div>

      <div className="max-w-md mx-auto px-5">
        {/* AI 快捷入口 */}
        <button
          onClick={() => navigate('/add')}
          className="w-full mt-4 flex items-center gap-3 bg-white rounded-2xl px-4 py-3.5 shadow-sm border border-gray-100 active:scale-[0.98] transition-transform"
        >
          <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center">
            <Sparkles size={18} className="text-emerald-500" />
          </div>
          <span className="text-sm text-gray-400">说一句话或传张截图，AI 帮你记账…</span>
        </button>

        {error && (
          <div className="mt-4 text-sm text-red-500 bg-red-50 rounded-xl px-4 py-3">{error}</div>
        )}

        {/* 最近消费 */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-gray-800">最近{flowLabel}</h2>
            <button onClick={() => navigate(`/stats?flow=${listFlow}`)} className="text-xs text-emerald-600">
              查看全部
            </button>
          </div>

          {/* 账单收支筛选 */}
          <div className="flex bg-gray-100 rounded-full p-0.5 text-xs mb-3 w-fit">
            <button
              onClick={() => setListFlow('expense')}
              className={`px-4 py-1.5 rounded-full transition-colors ${
                listFlow === 'expense' ? 'bg-white shadow text-orange-500 font-medium' : 'text-gray-500'
              }`}
            >
              支出 {flowCounts.expense}
            </button>
            <button
              onClick={() => setListFlow('income')}
              className={`px-4 py-1.5 rounded-full transition-colors ${
                listFlow === 'income' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'
              }`}
            >
              收入 {flowCounts.income}
            </button>
          </div>

          <div className="bg-white rounded-2xl px-4 shadow-sm border border-gray-100 divide-y divide-gray-50">
            {listBills.length ? (
              listBills.map(bill => (
                <BillItem key={bill.id} bill={bill} onEdit={handleEdit} onDelete={handleDelete} />
              ))
            ) : (
              <div className="py-10 text-center text-sm text-gray-300">
                还没有{flowLabel}账单，点右下角 + 记一笔吧
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
