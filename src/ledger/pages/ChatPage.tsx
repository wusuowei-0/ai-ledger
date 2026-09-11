import { useEffect, useRef, useState } from 'react';
import { Send, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { aiChatStream } from '../api';
import { localDb } from '../db';
import { buildLedgerContext } from '../stats';
import type { ChatMsg } from '../types';

const SUGGESTIONS = [
  '我这个月花了多少钱？',
  '我最近为什么这么费钱？',
  '本月哪个类别花得最多？',
  '给我一些省钱建议',
];

export function ChatPage() {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const [bills, setBills] = useState<Awaited<ReturnType<typeof localDb.getAllBills>>>([]);
  const [budget, setBudget] = useState<number | null>(null);

  // 加载历史聊天记录 + 账单数据
  useEffect(() => {
    localDb.getChatMessages().then(setMessages).catch(() => {});
    localDb.getAllBills().then(setBills).catch(() => {});
    localDb.getSettings().then(s => setBudget(s.monthly_budget)).catch(() => {});
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const send = async (msg?: string) => {
    const content = (msg || input).trim();
    if (!content || loading) return;
    setInput('');
    setLoading(true);

    const history = messages.map(m => ({ role: m.role, content: m.content }));
    const userMsg: ChatMsg = { role: 'user', content };
    setMessages(prev => [...prev, userMsg, { role: 'assistant', content: '' }]);
    localDb.addChatMessage(userMsg).catch(() => {});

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
      localDb.addChatMessage({ role: 'assistant', content: finalContent }).catch(() => {});
      setOffline(false);
    } catch (e: any) {
      const errContent = `⚠️ ${e.message || 'AI 请求失败'}（AI 功能需要联网且电脑端服务开启；记账与统计可离线使用）`;
      setMessages(prev => {
        const next = [...prev];
        next[next.length - 1] = { role: 'assistant', content: errContent };
        return next;
      });
      localDb.addChatMessage({ role: 'assistant', content: errContent }).catch(() => {});
      setOffline(true);
    } finally {
      setLoading(false);
    }
  };

  const clearChat = async () => {
    if (!window.confirm('清空所有对话记录？')) return;
    await localDb.clearChat();
    setMessages([]);
  };

  return (
    <div className="flex flex-col h-screen max-w-md mx-auto">
      <div className="pt-10 pb-3 px-5 border-b border-gray-100 bg-white/80 backdrop-blur sticky top-0 z-10 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Sparkles size={20} className="text-emerald-500" /> AI 消费助手
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">
            基于你的真实账单数据回答问题{offline ? ' · 当前离线' : ''}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            onClick={clearChat}
            className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 active:bg-gray-100"
            title="清空对话"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {messages.length === 0 && (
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
