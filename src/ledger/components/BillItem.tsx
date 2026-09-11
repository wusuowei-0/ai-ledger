import type { Bill } from '../types';
import { catMeta, fmtMoney } from '../types';

export function BillItem({ bill, onDelete, onEdit }: { bill: Bill; onDelete?: (id: string) => void; onEdit?: (id: string) => void }) {
  const meta = catMeta(bill.category);
  return (
    <div className="flex items-center gap-3 py-3">
      <div
        className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0"
        style={{ backgroundColor: meta.color + '18' }}
      >
        {meta.emoji}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-gray-800 truncate">
          {bill.merchant || bill.note || bill.category}
        </div>
        <div className="text-xs text-gray-400 mt-0.5">
          {bill.bill_date} · {bill.category}
          {bill.source !== 'manual' && <span className="ml-1 text-emerald-500">AI</span>}
        </div>
      </div>
      <div className={`text-sm font-semibold ${bill.type === 'income' ? 'text-emerald-600' : 'text-gray-900'}`}>
        {bill.type === 'income' ? '+' : '-'}¥{fmtMoney(bill.amount)}
      </div>
      {onEdit && (
        <button
          onClick={() => onEdit(bill.id)}
          className="text-xs text-gray-300 hover:text-emerald-500 px-1"
          aria-label="编辑"
        >
          ✎
        </button>
      )}
      {onDelete && (
        <button
          onClick={() => onDelete(bill.id)}
          className="text-xs text-gray-300 hover:text-red-400 px-1"
          aria-label="删除"
        >
          ✕
        </button>
      )}
    </div>
  );
}
