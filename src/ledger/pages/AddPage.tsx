import { useRef, useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Sparkles, ImagePlus, PencilLine, Loader2, X, ScanText } from 'lucide-react';
import { api } from '../api';
import { localDb, type LocalBill } from '../db';
import { useOCR } from '../useOCR';
import type { ParsedBill } from '../types';
import { CATEGORIES, catMeta, categoriesOf } from '../types';

type Mode = 'ai' | 'manual';

export function AddPage() {
  const navigate = useNavigate();
  const { id: editId } = useParams();
  const fileRef = useRef<HTMLInputElement>(null);

  const isEdit = Boolean(editId);

  const [mode, setMode] = useState<Mode>('ai');
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!isEdit);

  const { recognizing: ocring, progress: ocrProgress, recognize, reset: resetOcr } = useOCR();

  // AI 识别结果（可编辑），manual 模式直接编辑这个表单
  const [draft, setDraft] = useState<ParsedBill | null>(null);

  const emptyDraft = (): ParsedBill => ({
    type: 'expense',
    amount: 0,
    category: '餐饮',
    merchant: null,
    note: null,
    bill_date: new Date().toLocaleDateString('sv-SE'), // YYYY-MM-DD
    confidence: 'high',
  });

  // 编辑模式：从 IndexedDB 加载该账单并预填表单
  useEffect(() => {
    if (!editId) return;
    (async () => {
      try {
        const bills = await localDb.getAllBills();
        const target = bills.find(b => b.id === editId);
        if (!target) {
          setError('未找到这笔账单，可能已被删除');
          return;
        }
        setMode('manual');
        setDraft({
          type: target.type,
          amount: target.amount,
          category: target.category,
          merchant: target.merchant,
          note: target.note,
          bill_date: target.bill_date,
          confidence: 'high',
        });
      } catch (e: any) {
        setError(e.message || '读取账单失败');
      } finally {
        setLoaded(true);
      }
    })();
  }, [editId]);

  const pickImage = (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      setError('图片不能超过 8MB');
      return;
    }
    resetOcr();
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleOCR = async () => {
    if (!image) return;
    setError('');
    try {
      const result = await recognize(image);
      setText(prev => {
        const combined = [prev.trim(), result].filter(Boolean).join('\n');
        return combined;
      });
    } catch (e: any) {
      setError(e.message || '图片识字失败，建议手动输入');
    }
  };

  const handleRecognize = async () => {
    if (!text.trim() && !image) {
      setError('请输入一句话，或上传支付截图/发票');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { parsed } = await api.aiParse({ text: text.trim() || undefined, image: image || undefined });
      setDraft(parsed);
    } catch (e: any) {
      setError(e.message || 'AI 识别失败');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!draft || !draft.amount || draft.amount <= 0) {
      setError('金额必须大于 0');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (isEdit && editId) {
        await localDb.updateBill(editId, {
          type: draft.type,
          amount: draft.amount,
          category: draft.category,
          merchant: draft.merchant,
          note: draft.note,
          bill_date: draft.bill_date,
        });
      } else {
        await localDb.addBill({
          type: draft.type,
          amount: draft.amount,
          category: draft.category,
          merchant: draft.merchant,
          note: draft.note,
          bill_date: draft.bill_date,
          source: mode === 'ai' ? (image ? 'ai_image' : 'ai_text') : 'manual',
        });
      }
      navigate('/');
    } catch (e: any) {
      setError(e.message || '保存失败');
      setSaving(false);
    }
  };

  const field = (label: string, node: React.ReactNode) => (
    <div className="flex items-center justify-between py-3 border-b border-gray-50 last:border-0">
      <span className="text-sm text-gray-500 shrink-0 w-16">{label}</span>
      {node}
    </div>
  );

  if (!loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center text-gray-400 text-sm">
        加载中…
      </div>
    );
  }

  return (
    <div className="pb-24 max-w-md mx-auto px-5">
      <div className="pt-10 pb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">{isEdit ? '编辑账单' : '记一笔'}</h1>
        {!isEdit && (
          <div className="flex bg-gray-100 rounded-full p-0.5 text-xs">
            <button
              onClick={() => { setMode('ai'); setDraft(null); }}
              className={`px-3 py-1.5 rounded-full flex items-center gap-1 ${mode === 'ai' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'}`}
            >
              <Sparkles size={12} /> AI 记账
            </button>
            <button
              onClick={() => { setMode('manual'); setDraft(emptyDraft()); }}
              className={`px-3 py-1.5 rounded-full flex items-center gap-1 ${mode === 'manual' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'}`}
            >
              <PencilLine size={12} /> 手动
            </button>
          </div>
        )}
      </div>

      {/* AI 模式输入区（仅新增时显示） */}
      {!isEdit && mode === 'ai' && !draft && (
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder={'手动输入，或传支付截图 / 发票照片：\n「今天吃火锅花了168，三个人AA」\n「打车去公司 23.5」'}
            rows={4}
            className="w-full text-sm resize-none outline-none placeholder:text-gray-300"
          />
          {image && (
            <div className="mt-2">
              <div className="relative inline-block">
                <img src={image} alt="预览" className="h-24 rounded-lg border border-gray-100" />
                <button
                  onClick={() => { setImage(null); resetOcr(); }}
                  className="absolute -top-2 -right-2 w-5 h-5 bg-gray-800/70 text-white rounded-full flex items-center justify-center"
                >
                  <X size={12} />
                </button>
              </div>
              <div className="mt-2">
                <button
                  onClick={handleOCR}
                  disabled={ocring}
                  className="flex items-center gap-1.5 text-xs text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg disabled:opacity-60 active:bg-emerald-100"
                >
                  {ocring ? <Loader2 size={13} className="animate-spin" /> : <ScanText size={13} />}
                  {ocring ? '正在提取文字…' : '提取图中文字'}
                </button>
                {ocring && (
                  <div className="mt-1.5 w-48 h-1 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.round(ocrProgress * 100)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="flex items-center justify-between mt-3">
            <button
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 text-sm text-gray-500 bg-gray-50 px-3 py-2 rounded-xl active:bg-gray-100"
            >
              <ImagePlus size={16} /> 截图/拍照
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => e.target.files?.[0] && pickImage(e.target.files[0])}
            />
            <button
              onClick={handleRecognize}
              disabled={loading}
              className="flex items-center gap-1.5 bg-emerald-500 text-white text-sm font-medium px-5 py-2 rounded-xl disabled:opacity-60 active:scale-95 transition-transform"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
              {loading ? 'AI 识别中…' : 'AI 识别'}
            </button>
          </div>
        </div>
      )}

      {/* 识别结果 / 手动表单 */}
      {draft && (
        <div className="bg-white rounded-2xl px-4 py-2 shadow-sm border border-gray-100 mt-2">
          {mode === 'ai' && (
            <div className="flex items-center gap-1.5 text-xs text-emerald-600 pt-3">
              <Sparkles size={13} /> AI 已识别，请确认后保存
              {draft.confidence === 'low' && <span className="text-orange-500">（识别置信度较低，请核对）</span>}
            </div>
          )}
          {field('类型', (
            <div className="flex bg-gray-100 rounded-full p-0.5 text-xs">
              <button
                onClick={() => setDraft({ ...draft, type: 'expense', category: CATEGORIES[0] })}
                className={`px-3 py-1 rounded-full ${draft.type === 'expense' ? 'bg-white shadow text-orange-500 font-medium' : 'text-gray-400'}`}
              >
                支出
              </button>
              <button
                onClick={() => setDraft({ ...draft, type: 'income', category: categoriesOf('income')[0] })}
                className={`px-3 py-1 rounded-full ${draft.type === 'income' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-400'}`}
              >
                收入
              </button>
            </div>
          ))}
          {field('金额', (
            <input
              type="number"
              inputMode="decimal"
              value={draft.amount || ''}
              onChange={e => setDraft({ ...draft, amount: Number(e.target.value) })}
              className={`text-right text-lg font-semibold outline-none w-40 ${draft.type === 'income' ? 'text-emerald-600' : 'text-gray-900'}`}
              placeholder="0.00"
            />
          ))}
          {field('类别', (
            <div className="flex flex-wrap gap-1.5 justify-end max-w-[70%]">
              {categoriesOf(draft.type).map(c => (
                <button
                  key={c}
                  onClick={() => setDraft({ ...draft, category: c })}
                  className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                    draft.category === c
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-600 font-medium'
                      : 'border-gray-150 text-gray-400 border-gray-200'
                  }`}
                >
                  {catMeta(c).emoji}{c}
                </button>
              ))}
            </div>
          ))}
          {field('商家', (
            <input
              value={draft.merchant || ''}
              onChange={e => setDraft({ ...draft, merchant: e.target.value || null })}
              className="text-right text-sm text-gray-700 outline-none w-40"
              placeholder="选填"
            />
          ))}
          {field('日期', (
            <input
              type="date"
              value={draft.bill_date}
              onChange={e => setDraft({ ...draft, bill_date: e.target.value })}
              className="text-right text-sm text-gray-700 outline-none"
            />
          ))}
          {field('备注', (
            <input
              value={draft.note || ''}
              onChange={e => setDraft({ ...draft, note: e.target.value || null })}
              className="text-right text-sm text-gray-700 outline-none w-48"
              placeholder="选填"
            />
          ))}

          <div className="flex gap-3 py-4">
            {mode === 'ai' && (
              <button
                onClick={() => setDraft(null)}
                className="flex-1 py-3 rounded-xl bg-gray-100 text-gray-600 text-sm font-medium active:bg-gray-200"
              >
                重新识别
              </button>
            )}
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-[2] py-3 rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-60 active:scale-[0.98] transition-transform"
            >
              {saving ? '保存中…' : (isEdit ? '✓ 保存修改' : '✓ 保存这笔账')}
            </button>
          </div>
        </div>
      )}

      {error && <div className="mt-3 text-sm text-red-500 bg-red-50 rounded-xl px-4 py-3">{error}</div>}

      {mode === 'ai' && !draft && (
        <p className="text-[11px] text-gray-300 mt-4 text-center leading-relaxed">
          支持微信/支付宝支付截图、发票照片、银行短信截图<br />AA 平摊也能自动算出你自己的那份
        </p>
      )}
    </div>
  );
}
