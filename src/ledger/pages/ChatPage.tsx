import { useEffect, useRef, useState } from 'react';
import { Send, Loader2, Sparkles, Trash2, Plus, MessageSquare, ChevronLeft, X } from 'lucide-react';
import { aiChatStream } from '../api';
import { localDb, type Conversation } from '../db';
import { buildLedgerContext } from '../stats';
import type { ChatMsg } from '../types';

const SUGGESTIONS = [
  '我这个月花了多少钱？',
  '我最近为什么这么费钱？',
  '本月哪个类别花得最多？',
  '给我一些省钱建议',
];

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const p = (n: number) => String(n).padStart(2, '0');
  if (sameDay) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return sameYear ? md : `${d.getFullYear()}年${md}`;
}

export function ChatPage() {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [convId, setConvId] = useState<string | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [showList, setShowList] = useState(false);
  const [ready, setReady] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevLen = useRef(0);

  const [bills, setBills] = useState<Awaited<ReturnType<typeof localDb.getAllBills>>>([]);
  const [budget, setBudget] = useState<number | null>(null);

  // 初始化：账单数据 + 最近一个会话（没有会话就停在新建状态，不弹历史）
  useEffect(() => {
    localDb.getAllBills().then(setBills).catch(() => {});
    localDb.getSettings().then(s => setBudget(s.monthly_budget)).catch(() => {});
    localDb
      .getConversations()
      .then(list => {
        setConvs(list);
        const latest = list[0];
        if (latest) {
          setConvId(latest.id);
          return localDb.getChatMessages(latest.id).then(setMessages);
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  // 滚动：首次进入 / 切换会话 / 流式输出中 → 直接定位底部（不播放滚动动画，避免"刷"一遍历史）
  useEffect(() => {
    const grew = messages.length > prevLen.current;
    prevLen.current = messages.length;
    bottomRef.current?.scrollIntoView({ behavior: !grew || loading ? 'auto' : 'smooth' });
  }, [messages, loading]);

  const loadConversation = async (id: string) => {
    setShowList(false);
    setConvId(id);
    prevLen.current = 0; // 切换会话时也直接定位到底部
    const list = await localDb.getChatMessages(id);
    setMessages(list);
  };

  const newConversation = () => {
    setShowList(false);
    setConvId(null);
    setMessages([]);
    prevLen.current = 0;
  };

  const removeConversation = async (id: string) => {
    if (!window.confirm('删除这个对话？（只删对话记录，账单不受影响）')) return;
    await localDb.deleteConversation(id);
    const list = await localDb.getConversations();
    setConvs(list);
    if (id === convId) {
      const next = list[0];
      if (next) {
        setConvId(next.id);
        setMessages(await localDb.getChatMessages(next.id));
      } else {
        setConvId(null);
        setMessages([]);
      }
    }
  };

  const send = async (msg?: string) => {
    const content = (msg || input).trim();
    if (!content || loading) return;
    setInput('');
    setLoading(true);

    // 还没有会话 → 用第一句话当标题新建一个
    let id = convId;
    if (!id) {
      const conv = await localDb.createConversation(content);
      id = conv.id;
      setConvId(id);
      setConvs(prev => [conv, ...prev]);
    } else {
      localDb.touchConversation(id).then(() => localDb.getConversations().then(setConvs)).catch(() => {});
    }

    const history = messages.map(m => ({ role: m.role, content: m.content }));
    const userMsg: ChatMsg = { role: 'user', content };
    setMessages(prev => [...prev, userMsg, { role: 'assistant', content: '' }]);
    localDb.addChatMessage(id, userMsg).catch(() => {});

    try {
      const ledgerContext = buildLedgerContext(bills, budget);
      let finalContent = '';
      await aiChatStream(content, history, chunk => {
        finalContent += chunk;
        setMessages(prev => {
          const next = [...prev];
          next[next.length - 1] = {
            role: 'assistant',
            content: next[next.length - 1].content + chunk,
          };
          return next;
        });
      }, ledgerContext);
      localDb.addChatMessage(id, { role: 'assistant', content: finalContent }).catch(() => {});
      localDb.getConversations().then(setConvs).catch(() => {});
      setOffline(false);
    } catch (e: any) {
      const errContent = `⚠️ ${e.message || 'AI 请求失败'}（AI 功能需要联网；记账与统计可离线使用）`;
      setMessages(prev => {
        const next = [...prev];
        next[next.length - 1] = { role: 'assistant', content: errContent };
        return next;
      });
      localDb.addChatMessage(id, { role: 'assistant', content: errContent }).catch(() => {});
      setOffline(true);
    } finally {
      setLoading(false);
    }
  };

  const clearCurrent = async () => {
    if (!convId) return;
    if (!window.confirm('清空当前对话？（只删对话记录，账单不受影响）')) return;
    await localDb.clearChat(convId);
    const list = await localDb.getConversations();
    setConvs(list);
    setConvId(null);
    setMessages([]);
    prevLen.current = 0;
  };

  return (
    <div className="flex flex-col h-screen max-w-md mx-auto">
      <div className="pt-10 pb-3 px-5 border-b border-gray-100 bg-white/80 backdrop-blur sticky top-0 z-20 flex items-center justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Sparkles size={20} className="text-emerald-500" /> AI 消费助手
          </h1>
          <p className="text-xs text-gray-400 mt-0.5 truncate">
            {convId
              ? `当前对话：${convs.find(c => c.id === convId)?.title || '对话'}`
              : '新对话（发送后自动保存）'}
            {offline ? ' · 当前离线' : ''}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={newConversation}
            className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-600 active:bg-emerald-50"
            title="新建对话"
          >
            <Plus size={18} />
          </button>
          <button
            onClick={() => setShowList(v => !v)}
            className="w-8 h-8 rounded-full flex items-center justify-center text-gray-500 active:bg-gray-100"
            title="历史对话"
          >
            <MessageSquare size={16} />
          </button>
          {messages.length > 0 && (
            <button
              onClick={clearCurrent}
              className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 active:bg-gray-100"
              title="清空当前对话"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>

      {/* 历史对话面板 */}
      {showList && (
        <div className="border-b border-gray-100 bg-gray-50/95 backdrop-blur px-4 py-3 max-h-[45vh] overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-gray-500">历史对话（{convs.length}）</span>
            <button onClick={() => setShowList(false)} className="text-gray-400 p-1">
              <X size={14} />
            </button>
          </div>
          {convs.length === 0 && <p className="text-xs text-gray-400 py-2">还没有历史对话</p>}
          <div className="space-y-1.5">
            {convs.map(c => (
              <div
                key={c.id}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 ${
                  c.id === convId ? 'bg-emerald-50 border border-emerald-200' : 'bg-white border border-gray-100'
                }`}
              >
                <button onClick={() => loadConversation(c.id)} className="flex-1 min-w-0 text-left">
                  <div className={`text-sm truncate ${c.id === convId ? 'text-emerald-700 font-medium' : 'text-gray-700'}`}>
                    {c.title || '未命名对话'}
                  </div>
                  <div className="text-[11px] text-gray-400 mt-0.5">{fmtTime(c.updated_at)}</div>
                </button>
                <button
                  onClick={() => removeConversation(c.id)}
                  className="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center text-gray-300 active:bg-red-50 active:text-red-400"
                  title="删除该对话"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
          <button
            onClick={newConversation}
            className="mt-2 w-full py-2.5 rounded-xl border border-dashed border-gray-300 text-xs text-gray-500 flex items-center justify-center gap-1 active:bg-white"
          >
            <Plus size={13} /> 新建对话
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {ready && messages.length === 0 && (
          <div className="pt-8">
            <div className="text-center text-sm text-gray-400 mb-4">试试问我：</div>
            <div className="space-y-2">
              {SUGGESTIONS.map(s => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="w-full text-left text-sm bg-white border border-gray-100 shadow-sm rounded-xl px-4 py-3 text-gray-600 active:bg-gray-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                m.role === 'user'
                  ? 'bg-emerald-500 text-white rounded-br-md'
                  : 'bg-white border border-gray-100 shadow-sm text-gray-800 rounded-bl-md'
              }`}
            >
              {m.content || (
                <span className="flex items-center gap-1.5 text-gray-400">
                  <Loader2 size={14} className="animate-spin" /> 思考中…
                </span>
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="px-4 pb-20 pt-2 bg-gradient-to-t from-gray-50 via-gray-50">
        {convId && (
          <button
            onClick={newConversation}
            className="mb-2 text-[11px] text-gray-400 flex items-center gap-1 active:text-emerald-600"
          >
            <ChevronLeft size={12} /> 开一个新对话（不影响当前这个）
          </button>
        )}
        <div className="flex items-center gap-2 bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-2">
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && send()}
            placeholder="问问你的消费情况…"
            className="flex-1 text-sm outline-none py-1.5 placeholder:text-gray-300"
          />
          <button
            onClick={() => send()}
            disabled={loading || !input.trim()}
            className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center disabled:opacity-40 active:scale-90 transition-transform"
          >
            {loading ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}
