import { useRef, useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Sparkles, ImagePlus, PencilLine, Loader2, X, ScanText, Plus, Trash2, ListChecks } from 'lucide-react';
import { api } from '../api';
import { localDb, type LocalBill } from '../db';
import { useOCR } from '../useOCR';
import type { ParsedBill } from '../types';
import { CATEGORIES, catMeta, categoriesOf, fmtMoney } from '../types';

type Mode = 'ai' | 'batch' | 'manual';

export function AddPage() {
  const navigate = useNavigate();
  const { id: editId } = useParams();
  const fileRef = useRef<HTMLInputElement>(null);

  const isEdit = Boolean(editId);

  const [mode, setMode] = useState<Mode>('ai');
  const [text, setText] = useState('');
  // 支持一次选多张截图/照片（最多 6 张）
  const [images, setImages] = useState<string[]>([]);
  const MAX_IMAGES = 6;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!isEdit);

  const { recognizing: ocring, progress: ocrProgress, recognize, reset: resetOcr } = useOCR();

  const emptyDraft = (type: 'expense' | 'income' = 'expense'): ParsedBill => ({
    type,
    amount: 0,
    category: categoriesOf(type)[0],
    merchant: null,
    note: null,
    bill_date: new Date().toLocaleDateString('sv-SE'), // YYYY-MM-DD
    confidence: 'high',
  });

  /** 批量录入用的一行空白草稿 */
  const newRow = (type: 'expense' | 'income' = 'expense') => ({ ...emptyDraft(type), _sel: true });

  // AI 识别结果（可编辑），manual 模式直接编辑这个表单
  const [draft, setDraft] = useState<ParsedBill | null>(null);
  // 批量识别结果：多条草稿，每条带勾选状态
  const [batchDrafts, setBatchDrafts] = useState<(ParsedBill & { _sel: boolean })[] | null>(null);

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

  const readAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(file);
    });

  /** 选取一张或多张图片（追加到已有图片后面） */
  const pickImages = async (files: FileList) => {
    const list = Array.from(files);
    if (!list.length) return;
    const tooBig = list.find(f => f.size > 8 * 1024 * 1024);
    if (tooBig) {
      setError(`「${tooBig.name}」超过 8MB，请压缩后再上传`);
      return;
    }
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setError(`最多一次识别 ${MAX_IMAGES} 张图片`);
      return;
    }
    const accepted = list.slice(0, room);
    if (list.length > room) setError(`最多一次识别 ${MAX_IMAGES} 张，已添加前 ${room} 张`);
    else setError('');
    try {
      resetOcr();
      const urls = await Promise.all(accepted.map(readAsDataUrl));
      setImages(prev => [...prev, ...urls]);
    } catch (e: any) {
      setError(e.message || '图片读取失败');
    }
  };

  const removeImage = (i: number) => {
    resetOcr();
    setImages(prev => prev.filter((_, idx) => idx !== i));
  };

  const handleOCR = async () => {
    if (!images.length) return;
    setError('');
    try {
      // 多张时逐张提取文字，合并成一段描述
      const parts: string[] = [];
      for (const img of images) {
        parts.push(await recognize(img));
      }
      const result = parts.filter(Boolean).join('\n');
      setText(prev => [prev.trim(), result].filter(Boolean).join('\n'));
    } catch (e: any) {
      setError(e.message || '图片识字失败，建议手动输入');
    }
  };

  const handleRecognize = async () => {
    if (!text.trim() && !images.length) {
      setError('请输入一句话，或上传支付截图/发票');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const payload = { text: text.trim() || undefined, images: images.length ? images : undefined };
      // 优先走批量接口（一次识别出多条）；旧后端不支持时降级单条
      let multi: { parsed: ParsedBill[] } | null = null;
      try {
        multi = await api.aiParseMulti(payload);
      } catch (err: any) {
        // 多张图一次性识别失败（比如图片过多/超时）→ 逐张识别后合并结果
        if (images.length > 1) {
          const merged: ParsedBill[] = [];
          let lastErr: any = err;
          for (const img of images) {
            try {
              const one = await api.aiParseMulti({ text: text.trim() || undefined, images: [img] });
              if (one) merged.push(...one.parsed);
            } catch (e2) {
              lastErr = e2;
            }
          }
          if (merged.length) {
            if (merged.length === 1) setDraft(merged[0]);
            else setBatchDrafts(merged.map(d => ({ ...d, _sel: true })));
            return;
          }
          throw lastErr;
        }
        throw err;
      }
      if (multi === null) {
        const { parsed } = await api.aiParse(payload);
        setDraft(parsed);
      } else if (multi.parsed.length === 1) {
        setDraft(multi.parsed[0]);
      } else {
        setBatchDrafts(multi.parsed.map(d => ({ ...d, _sel: true })));
      }
    } catch (e: any) {
      setError(e.message || 'AI 识别失败');
    } finally {
      setLoading(false);
    }
  };

  // ===== 批量草稿操作 =====
  const toggleSel = (i: number) =>
    setBatchDrafts(prev => (prev ? prev.map((d, idx) => (idx === i ? { ...d, _sel: !d._sel } : d)) : prev));
  const toggleAllSel = () =>
    setBatchDrafts(prev => {
      if (!prev) return prev;
      const allSel = prev.every(d => d._sel);
      return prev.map(d => ({ ...d, _sel: !allSel }));
    });
  const updateBatch = (i: number, patch: Partial<ParsedBill>) =>
    setBatchDrafts(prev => (prev ? prev.map((d, idx) => (idx === i ? { ...d, ...patch } : d)) : prev));
  const removeBatchRow = (i: number) =>
    setBatchDrafts(prev => {
      if (!prev) return prev;
      const next = prev.filter((_, idx) => idx !== i);
      if (next.length) return next;
      // 手动批量模式下不允许空到没有行，保留一行空白继续填（沿用相邻行/预置的类型）
      const keepType = prev[Math.max(0, i - 1)]?.type ?? 'expense';
      return mode === 'batch' ? [newRow(keepType)] : null;
    });
  const addBatchRow = () =>
    setBatchDrafts(prev => {
      // 新行的类型跟随上一行，连续录入收入时不用每行都切
      const lastType = prev?.[prev.length - 1]?.type ?? 'expense';
      return [...(prev || []), newRow(lastType)];
    });

  const selCount = batchDrafts?.filter(d => d._sel).length || 0;
  const selTotal = batchDrafts?.filter(d => d._sel).reduce((s, d) => s + (d.amount > 0 ? d.amount : 0), 0) || 0;

  const handleSaveBatch = async () => {
    const items = (batchDrafts || []).filter(d => d._sel && d.amount > 0);
    if (!items.length) {
      setError('请至少勾选一笔金额大于 0 的账单');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const source = mode === 'ai' ? (images.length ? 'ai_image' : 'ai_text') : 'manual';
      for (const d of items) {
        await localDb.addBill({
          type: d.type,
          amount: d.amount,
          category: d.category,
          merchant: d.merchant,
          note: d.note,
          bill_date: d.bill_date,
          source,
        });
      }
      navigate('/');
    } catch (e: any) {
      setError(e.message || '批量保存失败');
      setSaving(false);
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
          source: mode === 'ai' ? (images.length ? 'ai_image' : 'ai_text') : 'manual',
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
              onClick={() => { setMode('ai'); setDraft(null); setBatchDrafts(null); }}
              className={`px-3 py-1.5 rounded-full flex items-center gap-1 ${mode === 'ai' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'}`}
            >
              <Sparkles size={12} /> AI 记账
            </button>
            <button
              onClick={() => { setMode('batch'); setDraft(null); setBatchDrafts([newRow(draft?.type ?? 'expense')]); }}
              className={`px-3 py-1.5 rounded-full flex items-center gap-1 ${mode === 'batch' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'}`}
            >
              <ListChecks size={12} /> 批量
            </button>
            <button
              onClick={() => { setMode('manual'); setDraft(emptyDraft(draft?.type ?? 'expense')); setBatchDrafts(null); }}
              className={`px-3 py-1.5 rounded-full flex items-center gap-1 ${mode === 'manual' ? 'bg-white shadow text-emerald-600 font-medium' : 'text-gray-500'}`}
            >
              <PencilLine size={12} /> 手动
            </button>
          </div>
        )}
      </div>

      {/* AI 模式输入区（仅新增、且没有草稿时显示） */}
      {!isEdit && mode === 'ai' && !draft && !batchDrafts && (
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder={'手动输入，或传支付截图 / 发票照片（可一次选多张）：\n「今天吃火锅花了168，三个人AA」\n「打车去公司 23.5」'}
            rows={4}
            className="w-full text-sm resize-none outline-none placeholder:text-gray-300"
          />
          {images.length > 0 && (
            <div className="mt-2">
              <div className="flex flex-wrap gap-2">
                {images.map((src, i) => (
                  <div key={i} className="relative">
                    <img src={src} alt={`第${i + 1}张`} className="h-20 w-20 object-cover rounded-lg border border-gray-100" />
                    <button
                      onClick={() => removeImage(i)}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-gray-800/70 text-white rounded-full flex items-center justify-center"
                      aria-label={`删除第${i + 1}张`}
                    >
                      <X size={12} />
                    </button>
                    <span className="absolute bottom-1 left-1 text-[10px] px-1 rounded bg-black/45 text-white leading-4">
                      {i + 1}
                    </span>
                  </div>
                ))}
                {images.length < MAX_IMAGES && (
                  <button
                    onClick={() => fileRef.current?.click()}
                    className="h-20 w-20 rounded-lg border border-dashed border-gray-200 text-gray-300 flex flex-col items-center justify-center gap-1 active:bg-gray-50"
                  >
                    <Plus size={16} />
                    <span className="text-[10px]">加图片</span>
                  </button>
                )}
              </div>
              <div className="mt-2 flex items-center gap-3 flex-wrap">
                <span className="text-[11px] text-gray-400">已选 {images.length}/{MAX_IMAGES} 张</span>
                <button
                  onClick={handleOCR}
                  disabled={ocring}
                  className="flex items-center gap-1.5 text-xs text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg disabled:opacity-60 active:bg-emerald-100"
                >
                  {ocring ? <Loader2 size={13} className="animate-spin" /> : <ScanText size={13} />}
                  {ocring ? '正在提取文字…' : '提取图中文字'}
                </button>
              </div>
              {ocring && (
                <div className="mt-1.5 w-48 h-1 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.round(ocrProgress * 100)}%` }}
                  />
                </div>
              )}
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
              multiple
              className="hidden"
              onChange={e => {
                if (e.target.files?.length) pickImages(e.target.files);
                e.target.value = '';
              }}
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

      {/* 批量草稿：AI 拆分结果 或 手动批量录入，逐条确认后一次入账 */}
      {!isEdit && batchDrafts && (
        <div className="mt-2">
          <div className="px-1 pb-1.5 text-xs text-gray-400">
            {mode === 'ai' ? 'AI 已拆分出多条，请逐条核对后入账' : '逐行填写，一次保存多笔（金额 > 0 才会入账）'}
          </div>
          {/* 顶部汇总条 */}
          <div className="flex items-center justify-between bg-white rounded-xl px-4 py-3 shadow-sm border border-gray-100">
            <button
              onClick={toggleAllSel}
              className="flex items-center gap-2 text-sm text-gray-600 active:opacity-70"
            >
              <span
                className={`w-[18px] h-[18px] rounded flex items-center justify-center border ${
                  batchDrafts.every(d => d._sel) ? 'bg-emerald-500 border-emerald-500' : 'bg-white border-gray-300'
                }`}
              >
                {batchDrafts.every(d => d._sel) && <span className="text-white text-[10px] leading-none">✓</span>}
              </span>
              全选
            </button>
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <ListChecks size={14} className="text-emerald-500" />
              已选 {selCount} 笔 · 合计
              <span className="text-gray-900 font-semibold">¥{fmtMoney(selTotal)}</span>
            </div>
          </div>

          {/* 草稿卡片列表 */}
          {batchDrafts.map((d, i) => (
            <div
              key={i}
              className={`bg-white rounded-2xl px-4 py-3 shadow-sm border mt-2 ${
                d._sel ? 'border-emerald-200' : 'border-gray-100 opacity-60'
              }`}
            >
              <div className="flex items-center gap-2">
                <button
                  onClick={() => toggleSel(i)}
                  className={`w-[18px] h-[18px] shrink-0 rounded flex items-center justify-center border ${
                    d._sel ? 'bg-emerald-500 border-emerald-500' : 'bg-white border-gray-300'
                  }`}
                >
                  {d._sel && <span className="text-white text-[10px] leading-none">✓</span>}
                </button>
                <select
                  value={d.type}
                  onChange={e => {
                    const t = e.target.value as 'expense' | 'income';
                    updateBatch(i, { type: t, category: categoriesOf(t)[0] });
                  }}
                  className="text-xs bg-gray-50 rounded-lg px-1.5 py-1 outline-none text-gray-600"
                >
                  <option value="expense">支出</option>
                  <option value="income">收入</option>
                </select>
                <select
                  value={categoriesOf(d.type).includes(d.category) ? d.category : ''}
                  onChange={e => updateBatch(i, { category: e.target.value })}
                  className="text-xs bg-gray-50 rounded-lg px-1.5 py-1 outline-none text-gray-600 max-w-[7.5rem]"
                >
                  {!categoriesOf(d.type).includes(d.category) && <option value="">分类?</option>}
                  {categoriesOf(d.type).map(c => (
                    <option key={c} value={c}>{catMeta(c).emoji} {c}</option>
                  ))}
                </select>
                <div className="ml-auto flex items-center gap-1">
                  <span className="text-gray-300 text-sm">¥</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={d.amount || ''}
                    onChange={e => updateBatch(i, { amount: Number(e.target.value) })}
                    className={`text-right text-lg font-semibold outline-none w-24 ${
                      d.type === 'income' ? 'text-emerald-600' : 'text-gray-900'
                    }`}
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 mt-2 pl-[26px]">
                <input
                  value={d.merchant || ''}
                  onChange={e => updateBatch(i, { merchant: e.target.value || null })}
                  className="flex-1 min-w-0 text-xs text-gray-600 bg-gray-50 rounded-lg px-2 py-1.5 outline-none"
                  placeholder="商家（选填）"
                />
                <input
                  type="date"
                  value={d.bill_date}
                  onChange={e => updateBatch(i, { bill_date: e.target.value })}
                  className="text-xs text-gray-600 bg-gray-50 rounded-lg px-2 py-1.5 outline-none shrink-0"
                />
                <button
                  onClick={() => removeBatchRow(i)}
                  className="shrink-0 w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-400 active:bg-red-50"
                  title="删除这条"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="mt-1.5 pl-[26px]">
                <input
                  value={d.note || ''}
                  onChange={e => updateBatch(i, { note: e.target.value || null })}
                  className="w-full text-xs text-gray-500 bg-gray-50 rounded-lg px-2 py-1.5 outline-none"
                  placeholder="备注（选填）"
                />
              </div>
              {d.confidence === 'low' && (
                <div className="mt-1 pl-[26px] text-[11px] text-orange-500">⚠ 这条识别置信度较低，请核对金额和分类</div>
              )}
            </div>
          ))}

          {/* 补一笔 */}
          <button
            onClick={addBatchRow}
            className="mt-2 w-full py-2.5 rounded-2xl border border-dashed border-gray-200 text-sm text-gray-400 flex items-center justify-center gap-1 active:bg-gray-50"
          >
            <Plus size={14} /> 补一笔
          </button>

          {/* 底部操作 */}
          <div className="flex gap-3 py-4">
            <button
              onClick={() => {
                setBatchDrafts(null);
                if (mode === 'batch') setMode('ai');
              }}
              className="flex-1 py-3 rounded-xl bg-gray-100 text-gray-600 text-sm font-medium active:bg-gray-200"
            >
              {mode === 'ai' ? '重新识别' : '取消'}
            </button>
            <button
              onClick={handleSaveBatch}
              disabled={saving || selCount === 0}
              className="flex-[2] py-3 rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-60 active:scale-[0.98] transition-transform"
            >
              {saving ? '保存中…' : `✓ 入账 ${selCount} 笔（¥${fmtMoney(selTotal)}）`}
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
              autoFocus={mode === 'manual'}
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
          支持微信/支付宝支付截图、发票照片、银行短信截图，<strong>可一次选多张图</strong>一起识别<br />整页账单可一次拆成多条，逐条确认后批量入账<br />收入和支出都能用 AI 识别、批量录入和手动记账
        </p>
      )}
    </div>
  );
}
