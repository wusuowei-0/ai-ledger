/**
 * 统一 AI 提供方封装
 * - 主力：DeepSeek（OpenAI 兼容接口，使用用户自己的 API Key）
 * - 兜底：CodeBuddy Agent SDK（若同时配置了 CODEBUDDY_API_KEY）
 *
 * 记账应用的 AI 识别（一句话/截图 → 结构化账单）与 AI 消费分析聊天都走这里。
 */
import { query } from '@tencent-ai/agent-sdk';

const DEEPSEEK_BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const AI_TIMEOUT_MS = 120000;

export type AISource = 'deepseek' | 'ark' | 'codebuddy' | 'none';

/** 当前生效的 AI 提供方 */
export function activeAISource(): AISource {
  if (process.env.DEEPSEEK_API_KEY) {
    const baseUrl = (process.env.DEEPSEEK_BASE_URL || '').toLowerCase();
    if (baseUrl.includes('volces.com')) return 'ark';
    return 'deepseek';
  }
  if (process.env.CODEBUDDY_API_KEY || process.env.CODEBUDDY_AUTH_TOKEN) return 'codebuddy';
  return 'none';
}

function maskKey(k?: string): string | undefined {
  return k ? k.slice(0, 6) + '****' + k.slice(-4) : undefined;
}

/** 给前端「我的」页面展示 AI 就绪状态 */
export function aiStatus(): {
  isLoggedIn: boolean;
  provider: AISource;
  method?: string;
  apiKey?: string;
  error?: string;
} {
  const provider = activeAISource();
  if (provider === 'none') {
    return {
      isLoggedIn: false,
      provider: 'none',
      error: '未配置 API Key：AI 识别与 AI 聊天暂不可用（手动记账不受影响）。请在 .env 中设置 DEEPSEEK_API_KEY。',
    };
  }
  const key = process.env.DEEPSEEK_API_KEY || process.env.CODEBUDDY_API_KEY || process.env.CODEBUDDY_AUTH_TOKEN;
  return {
    isLoggedIn: true,
    provider,
    method: 'env',
    apiKey: maskKey(key),
  };
}

interface CompleteOpts {
  json?: boolean;
  image?: string; // base64 data URL，给支持视觉的模型用
}

/** 一次性补全（用于把一句话/截图解析成账单 JSON） */
export async function complete(system: string, user: string, opts: CompleteOpts = {}): Promise<string> {
  const source = activeAISource();
  // Ark（火山方舟）走 OpenAI 兼容接口，与 DeepSeek 实现复用同一套 fetch 逻辑
  if (source === 'deepseek' || source === 'ark') return deepseekComplete(system, user, opts);
  if (source === 'codebuddy') return codebuddyComplete(system, user, opts);
  throw new Error('AI 未配置：请设置 DEEPSEEK_API_KEY（或 CODEBUDDY_API_KEY）');
}

/** 流式补全（用于 AI 消费分析聊天） */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export async function* streamChat(system: string, turns: ChatTurn[]): AsyncGenerator<string> {
  const source = activeAISource();
  // Ark（火山方舟）走 OpenAI 兼容接口，与 DeepSeek 实现复用同一套流式逻辑
  if (source === 'deepseek' || source === 'ark') {
    yield* deepseekStream(system, turns);
  } else if (source === 'codebuddy') {
    yield* codebuddyStream(system, turns);
  } else {
    throw new Error('AI 未配置：请设置 DEEPSEEK_API_KEY（或 CODEBUDDY_API_KEY）');
  }
}

// ============ DeepSeek 实现 ============

/** 判断当前模型是否支持视觉（图片输入） */
function supportsVision(): boolean {
  const m = (DEEPSEEK_MODEL || '').toLowerCase();
  return /vision|vl|gpt-4o|qwen-vl|multimodal|seed/i.test(m);
}

async function deepseekComplete(system: string, user: string, opts: CompleteOpts): Promise<string> {
  const messages: any[] = [{ role: 'system', content: system }];

  if (opts.image && supportsVision()) {
    // 支持视觉的模型（如豆包 vision、gpt-4o）：按 OpenAI 多模态格式传图
    messages.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: opts.image } },
        { type: 'text', text: user || '请从图片中提取记账信息' },
      ],
    });
  } else if (opts.image) {
    throw new Error(
      `当前模型（${DEEPSEEK_MODEL}）不支持图片识别。请先用「提取图中文字」提取文字，或在 .env 里换用支持视觉的模型（如 doubao-1.5-vision-pro-32k、gpt-4o）。`
    );
  } else {
    messages.push({ role: 'user', content: user });
  }

  const isArk = DEEPSEEK_BASE_URL.includes('volces.com');
  const body: any = {
    model: DEEPSEEK_MODEL,
    messages,
    temperature: opts.json ? 0.2 : 0.4,
    stream: false,
  };
  // 方舟推理模型默认开启思维链，图片识别会卡到超时；关闭后 2 秒即可返回
  if (isArk) body.thinking = { type: 'disabled' };

  const res = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`DeepSeek 请求失败 (${res.status})：${t.slice(0, 200)}`);
  }
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

async function* deepseekStream(system: string, turns: ChatTurn[]): AsyncGenerator<string> {
  const messages = [
    { role: 'system', content: system },
    ...turns.map(t => ({ role: t.role, content: t.content })),
  ];

  const res = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({ model: DEEPSEEK_MODEL, messages, temperature: 0.4, stream: true, ...(DEEPSEEK_BASE_URL.includes('volces.com') ? { thinking: { type: 'disabled' } } : {}) }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`DeepSeek 请求失败 (${res.status})：${t.slice(0, 200)}`);
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const payload = s.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        /* 忽略不完整的分片 */
      }
    }
  }
}

// ============ CodeBuddy 兜底实现（仅文本，非主力路径） ============

async function codebuddyComplete(system: string, user: string): Promise<string> {
  const stream = query({
    prompt: user,
    options: {
      cwd: process.cwd(),
      model: process.env.LEDGER_AI_MODEL || 'claude-sonnet-4',
      maxTurns: 1,
      systemPrompt: system,
      permissionMode: 'bypassPermissions',
    },
  });
  let text = '';
  for await (const msg of stream) {
    if (msg.type === 'assistant') {
      const content = (msg as any).message?.content;
      if (typeof content === 'string') text += content;
      else if (Array.isArray(content)) for (const b of content) if (b.type === 'text') text += b.text;
    }
  }
  return text;
}

async function* codebuddyStream(system: string, turns: ChatTurn[]): AsyncGenerator<string> {
  const historyText = turns
    .slice(0, -1)
    .map(t => `${t.role === 'user' ? '用户' : '助手'}：${t.content}`)
    .join('\n');
  const lastUser = turns[turns.length - 1]?.content || '你好';
  const prompt = historyText ? `以下是之前的对话：\n${historyText}\n\n用户新的问题：${lastUser}` : lastUser;

  const stream = query({
    prompt,
    options: {
      cwd: process.cwd(),
      model: process.env.LEDGER_AI_MODEL || 'claude-sonnet-4',
      maxTurns: 1,
      systemPrompt: system,
      permissionMode: 'bypassPermissions',
    },
  });
  for await (const msg of stream) {
    if (msg.type === 'assistant') {
      const content = (msg as any).message?.content;
      if (typeof content === 'string') yield content;
      else if (Array.isArray(content)) for (const b of content) if (b.type === 'text') yield b.text;
    }
  }
}
