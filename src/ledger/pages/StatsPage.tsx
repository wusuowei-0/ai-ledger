import { useEffect, useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { localDb, type LocalBill } from '../db';
import { computeStats, thisMonthStr, shiftMonth } from '../stats';
import { catMeta, fmtMoney } from '../types';
import { BillItem } from '../components/BillItem';

export function StatsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nowMonth = thisMonthStr();
  const [month, setMonth] = useState(nowMonth);
  const [bills, setBills] = useState<LocalBill[]>([]);
  // 支出 / 收入 两套视图结构完全一致，只是数据源不同（支持从首页带 ?flow=income 进来）
  const [flow, setFlow] = useState<'expense' | 'income'>(
    searchParams.get('flow') === 'income' ? 'income' : 'expense',
  );

  const loadAll = () => localDb.getAllBills().then(setBills).catch(() => {});
  useEffect(() => { loadAll(); }, []);

  const stats = useMemo(() => computeStats(bills, month), [bills, month]);

  const isIncome = flow === 'income';
  const cur = stats[flow];
  const flowLabel = isIncome ? '收入' : '支出';
  const barSolid = isIncome ? 'bg-emerald-500' : 'bg-orange-500';
  const barLight = isIncome ? 'bg-emerald-300' : 'bg-orange-300';
  const accentText = isIncome ? 'text-emerald-600' : 'text-orange-500';

  const maxDaily = Math.max(1, ...cur.dailyTrend.map(d => d.total));
  const maxMonthly = Math.max(1, ...cur.monthlyTrend.map(m => m.total));
  const catTotal = cur.byCategory.reduce((s, c) => s + c.total, 0);

  const handleDelete = async (id: string) => {
    if (!window.confirm('删除这笔账单？')) return;
    await localDb.deleteBill(id);
    loadAll();
  };

  const handleEdit = (id: string) => navigate(`/edit/${id}`);

  // 本月账单：明细跟随当前视图（支出 / 收入）
  const monthBills = bills
    .filter(b => b.bill_date.startsWith(month) && (isIncome ? b.type === 'income' : b.type !== 'income'))
    .sort((a, b) => (a.bill_date < b.bill_date ? 1 : a.bill_date > b.bill_date ? -1 : (b.created_at || '').localeCompare(a.created_at || '')));

  // ===== 饼图数据（环形）=====
  const R = 40;
  const CIRC = 2 * Math.PI * R;
  let cumOffset = 0;
  const pieSegments = cur.byCategory.map(c => {
    const pct = catTotal > 0 ? c.total / catTotal : 0;
    const seg = {
      category: c.category,
      color: catMeta(c.category).color,
      emoji: catMeta(c.category).emoji,
      pct,
      length: pct * CIRC,
      offset: cumOffset,
    };
    cumOffset += seg.length;
    return seg;
  });

  return (
    <div className="pb-24 max-w-md mx-auto px-5">
      {/* 月份切换 */}
      <div className="pt-10 pb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">{flowLabel}统计</h1>
        <div className="flex items-center gap-2 bg-white rounded-full px-2 py-1 shadow-sm border border-gray-100">
          <button onClick={() => setMonth(shiftMonth(month, -1))} className="p-1 text-gray-400">
            <ChevronLeft size={16} />
          </button>
          <span className="text-sm font-medium text-gray-700">{month}</span>
          <button
            onClick={() => setMonth(shiftMonth(month, 1))}
            disabled={month >= nowMonth}
            className="p-1 text-gray-400 disabled:opacity-30"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* 收支总览：点哪张卡就切到哪套分析，两套结构完全一致 */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => setFlow('expense')}
          className={`text-left bg-white rounded-2xl p-4 shadow-sm border transition-all ${
            !isIncome ? 'border-orange-300 ring-2 ring-orange-100' : 'border-gray-100 opacity-70'
          }`}
        >
          <div className="text-xs text-gray-400">本月支出</div>
          <div className="text-2xl font-bold text-orange-500 mt-0.5">
            ¥{fmtMoney(stats.monthTotal)}
          </div>
          <div className="text-[10px] text-gray-300 mt-0.5">{stats.expense.count} 笔</div>
        </button>
        <button
          onClick={() => setFlow('income')}
          className={`text-left bg-white rounded-2xl p-4 shadow-sm border transition-all ${
            isIncome ? 'border-emerald-300 ring-2 ring-emerald-100' : 'border-gray-100 opacity-70'
          }`}
        >
          <div className="text-xs text-gray-400">本月收入</div>
          <div className="text-2xl font-bold text-emerald-500 mt-0.5">
            ¥{fmtMoney(stats.monthIncome)}
          </div>
          <div className="text-[10px] text-gray-300 mt-0.5">{stats.income.count} 笔</div>
        </button>
      </div>

      {/* 结余 */}
      <div className="mt-3 bg-white rounded-2xl px-4 py-3 shadow-sm border border-gray-100 flex items-center justify-between">
        <span className="text-xs text-gray-400">本月结余（收入 − 支出）</span>
        <span className={`text-sm font-semibold ${stats.monthIncome - stats.monthTotal >= 0 ? 'text-emerald-600' : 'text-orange-500'}`}>
          {stats.monthIncome - stats.monthTotal >= 0 ? '+' : '−'}¥{fmtMoney(Math.abs(stats.monthIncome - stats.monthTotal))}
        </span>
      </div>

      {/* 分类饼图 + 占比 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <h2 className="text-sm font-semibold text-gray-800 mb-3">{flowLabel}分类占比</h2>
        {cur.byCategory.length ? (
          <div className="flex items-center gap-4">
            {/* 环形饼图 */}
            <svg viewBox="0 0 100 100" className="w-28 h-28 shrink-0">
              <circle cx="50" cy="50" r={R} fill="none" stroke="#f3f4f6" strokeWidth="16" />
              {pieSegments.map(seg => (
                <circle
                  key={seg.category}
                  cx="50"
                  cy="50"
                  r={R}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="16"
                  strokeDasharray={`${seg.length} ${CIRC - seg.length}`}
                  strokeDashoffset={-seg.offset}
                  transform="rotate(-90 50 50)"
                />
              ))}
              <text x="50" y="47" textAnchor="middle" className="fill-gray-400" style={{ fontSize: 7 }}>
                {isIncome ? '总收入' : '总支出'}
              </text>
              <text x="50" y="57" textAnchor="middle" className="fill-gray-800 font-bold" style={{ fontSize: 9 }}>
                ¥{Math.round(cur.total)}
              </text>
            </svg>
            {/* 图例 */}
            <div className="flex-1 space-y-2 min-w-0">
              {cur.byCategory.map(c => {
                const meta = catMeta(c.category);
                const pct = catTotal > 0 ? (c.total / catTotal) * 100 : 0;
                return (
                  <div key={c.category} className="flex items-center justify-between text-xs gap-2 flex-nowrap">
                    <span className="flex items-center gap-1.5 text-gray-600 min-w-0 flex-1">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                      <span className="truncate min-w-0">{meta.emoji} {c.category}</span>
                      <span className="text-gray-300 shrink-0">{c.count}笔</span>
                    </span>
                    <span className="font-medium text-gray-800 shrink-0 text-right whitespace-nowrap min-w-0">
                      ¥{fmtMoney(c.total)} <span className="text-gray-300">{pct.toFixed(0)}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-sm text-gray-300">本月暂无{flowLabel}数据</div>
        )}
      </div>

      {/* 每日趋势 */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <h2 className="text-sm font-semibold text-gray-800 mb-3">每日{flowLabel}趋势</h2>
        {cur.dailyTrend.some(d => d.total > 0) ? (
          <>
            {/* 柱子区域：最高值占满 100% 紧贴上沿，金额标签在柱子上方 */}
            <div className="flex items-end gap-[2px] h-36 mt-4">
              {cur.dailyTrend.map(d => {
                const hasData = d.total > 0;
                const heightPct = hasData ? (d.total / maxDaily) * 100 : 0;
                const val = Math.round(d.total);
                const vertical = String(val).length >= 3;
                return (
                  <div key={d.day} className="flex-1 h-full flex items-end group" title={`${d.day}: ¥${fmtMoney(d.total)}`}>
                    <div
                      className={`relative w-full rounded-t-sm transition-all ${hasData ? barSolid : 'bg-gray-100'}`}
                      style={{ height: `${heightPct}%` }}
                    >
                      {/* 金额标签：只显示有消费的天；高柱柱内白字，矮柱柱顶上方灰字；三位数竖排省宽度 */}
                      {hasData && (
                        <span
                          className={`absolute left-1/2 -translate-x-1/2 text-[7px] ${
                            heightPct > 20 ? 'top-0.5 text-white' : '-top-3.5 text-gray-600'
                          } ${vertical ? '' : 'whitespace-nowrap'}`}
                          style={vertical ? { writingMode: 'vertical-rl', textOrientation: 'mixed' } : undefined}
                        >
                          {val}
                        </span>
                      )}
                      {/* 悬停 tooltip：日期 + 金额 */}
                      {hasData && (
                        <span className="hidden group-hover:block absolute -top-9 left-1/2 -translate-x-1/2 bg-gray-800 text-white text-[9px] px-1.5 py-0.5 rounded whitespace-nowrap z-10 pointer-events-none">
                          {Number(d.day.slice(5, 7))}月{Number(d.day.slice(8))}日 {flowLabel} ¥{fmtMoney(d.total)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* 日期标签 */}
            <div className="flex gap-[2px] mt-1">
              {cur.dailyTrend.map(d => (
                <span key={d.day} className="flex-1 text-[8px] text-gray-300 text-center">{Number(d.day.slice(8))}</span>
              ))}
            </div>
            <div className="flex items-center justify-between text-[10px] text-gray-400 mt-2">
              <span>1日</span>
              <span className={`${accentText} font-medium`}>最高 ¥{fmtMoney(maxDaily)}</span>
              <span>{cur.dailyTrend.length}日</span>
            </div>
          </>
        ) : (
          <div className="py-6 text-center text-sm text-gray-300">本月暂无{flowLabel}数据</div>
        )}
      </div>

      {/* 近6个月对比（升序：左→右 从早到近） */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 mt-4">
        <h2 className="text-sm font-semibold text-gray-800 mb-3">近6个月{flowLabel}对比</h2>
        {cur.monthlyTrend.some(m => m.total > 0) ? (
          <>
            {/* 柱子区域：最高值占满 100% 紧贴上沿，金额标签在柱子上方 */}
            <div className="flex items-end gap-3 h-40 mt-4">
              {cur.monthlyTrend.map(m => {
                const hasData = m.total > 0;
                const heightPct = hasData ? (m.total / maxMonthly) * 100 : 0;
                const isCurrent = m.month === month;
                return (
                  <div key={m.month} className="flex-1 h-full flex items-end" title={`${m.month}: ¥${fmtMoney(m.total)}`}>
                    <div
                      className={`relative w-full rounded-t-md transition-all ${isCurrent ? barSolid : hasData ? barLight : 'bg-gray-100'}`}
                      style={{ height: `${heightPct}%` }}
                    >
                      {/* 金额标签：紧贴柱子顶部上方，跟随柱子高度 */}
                      {hasData && (
                        <span className={`absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] font-medium whitespace-nowrap ${isCurrent ? accentText : 'text-gray-500'}`}>
                          {Math.round(m.total)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* 月份标签 */}
            <div className="flex gap-3 mt-1">
              {cur.monthlyTrend.map(m => {
                const isCurrent = m.month === month;
                return (
                  <span key={m.month} className={`flex-1 text-[9px] text-center ${isCurrent ? `${accentText} font-medium` : 'text-gray-400'}`}>{m.month.slice(5)}月</span>
                );
              })}
            </div>
          </>
        ) : (
          <div className="py-6 text-center text-sm text-gray-300">暂无数据</div>
        )}
      </div>

      {/* 本月账单明细 */}
      <div className="mt-4">
        <h2 className="text-sm font-semibold text-gray-800 mb-1">本月{flowLabel}明细（{monthBills.length}笔）</h2>
        <div className="bg-white rounded-2xl px-4 shadow-sm border border-gray-100 divide-y divide-gray-50">
          {monthBills.length ? (
            monthBills.map(bill => <BillItem key={bill.id} bill={bill} onEdit={handleEdit} onDelete={handleDelete} />)
          ) : (
            <div className="py-8 text-center text-sm text-gray-300">本月还没有{flowLabel}账单</div>
          )}
        </div>
      </div>
    </div>
  );
}
