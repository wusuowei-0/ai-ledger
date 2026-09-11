'use strict';

// ============================================================================
//  记账 AI 代理 —— 腾讯云函数（SCF）Web 函数版（Web Server 模式）
//  直接启动一个 HTTP Server 监听 PORT（默认 9000，与控制台「监听端口」一致），
//  由腾讯云函数 URL 转发请求。只负责把记账描述 / 聊天转发给火山方舟(Ark)，
//  账单数据始终存用户手机本地（IndexedDB），本函数不存储任何用户数据。
//  环境变量：ARK_API_KEY / ARK_BASE_URL / ARK_MODEL（兼容别名 DEEPSEEK_*）
// ============================================================================

const http = require('http');

const ARK_API_KEY = process.env.ARK_API_KEY || process.env.DEEPSEEK_API_KEY || '';
const ARK_BASE_URL = (process.env.ARK_BASE_URL || process.env.DEEPSEEK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '');
const ARK_MODEL = process.env.ARK_MODEL || process.env.DEEPSEEK_MODEL || 'doubao-seed-2-1-pro-260628';
const AI_TIMEOUT_MS = 120000;
const IS_ARK = ARK_BASE_URL.includes('volces.com');

const EXPENSE_CATEGORIES = ['餐饮', '购物', '交通', '娱乐', '居住', '医疗', '教育', '通讯', '人情', '其他'];
const INCOME_CATEGORIES = ['工资', '奖金', '转账', '退款', '理财收益', '红包', '其他收入'];

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  try {
    return JSON.parse(objMatch[0]);
  } catch {
    return null;
  }
}

function supportsVision() {
  return /vision|vl|gpt-4o|qwen-vl|multimodal|seed/i.test(ARK_MODEL);
}

// 一次性补全（记账识别）
async function arkComplete(system, user, opts) {
  const messages = [{ role: 'system', content: system }];

  if (opts.image && supportsVision()) {
    messages.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: opts.image } },
        { type: 'text', text: user || '请从图片中提取记账信息' },
      ],
    });
  } else if (opts.image) {
    throw new Error(
      `当前模型（${ARK_MODEL}）不支持图片识别。请在云函数环境变量把 ARK_MODEL 换成支持视觉的模型（如 doubao-seed-...-vision）。`,
    );
  } else {
    messages.push({ role: 'user', content: user });
  }

  const body = {
    model: ARK_MODEL,
    messages,
    temperature: opts.json ? 0.2 : 0.4,
    stream: false,
  };
  if (IS_ARK) body.thinking = { type: 'disabled' }; // 关闭思维链，避免图片识别卡超时

  const res = await fetch(`${ARK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ARK_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Ark 请求失败 (${res.status})：${t.slice(0, 200)}`);
  }
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

// 流式补全（聊天），逐段 yield
async function* arkStream(system, turns) {
  const messages = [
    { role: 'system', content: system },
    ...turns.map((t) => ({ role: t.role, content: t.content })),
  ];

  const res = await fetch(`${ARK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ARK_API_KEY}`,
    },
    body: JSON.stringify({
      model: ARK_MODEL,
      messages,
      temperature: 0.4,
      stream: true,
      ...(IS_ARK ? { thinking: { type: 'disabled' } } : {}),
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Ark 请求失败 (${res.status})：${t.slice(0, 200)}`);
  }

  const reader = res.body.getReader();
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

// ============ 业务处理 ============

function checkLogin() {
  const ok = !!ARK_API_KEY;
  return {
    isLoggedIn: ok,
    provider: ok ? 'ark' : 'none',
    method: 'env',
    apiKey: ok ? ARK_API_KEY.slice(0, 6) + '****' + ARK_API_KEY.slice(-4) : undefined,
  };
}

async function handleParse(body) {
  const { text, image } = body || {};
  if (!text && !image) throw new Error('请提供文字描述或图片');

  const systemPrompt = [
    '你是一个记账信息提取助手。你的唯一任务是从用户提供的消费描述或图片（支付截图、发票、账单短信）中提取记账信息。',
    `支出类别：${EXPENSE_CATEGORIES.join('、')}。`,
    `收入类别：${INCOME_CATEGORIES.join('、')}。`,
    `如果是收款、转账、退款、工资、奖金、红包、理财收益等进账，type 设为 "income"，否则为 "expense"。`,
    `今天日期是 ${today()}。如果没有明确日期，使用今天。`,
    '注意：如果描述中包含 AA/平摊，金额应为用户自己承担的部分（如"168三人AA"则金额为56）。',
    '你必须只输出一个 JSON 对象，不要输出任何其他内容，格式如下：',
    '{"amount": 数字, "category": "类别", "merchant": "商家名或null", "note": "简短备注", "bill_date": "YYYY-MM-DD", "type": "expense或income", "confidence": "high或low"}',
    '如果完全无法识别出金额，输出 {"error": "无法识别"}。',
  ].join('\n');

  const output = await arkComplete(
    systemPrompt,
    image ? (text ? `用户补充说明：${text}` : '请从这张图片中提取记账信息') : `请从这句话中提取记账信息：${text}`,
    { json: true, image: image || undefined },
  );
  const parsed = extractJson(output);
  if (!parsed || parsed.error || !parsed.amount) {
    throw new Error(parsed?.error || 'AI 未能识别出有效的记账信息，请补充描述');
  }
  return {
    parsed: {
      type: parsed.type === 'income' ? 'income' : 'expense',
      amount: Number(parsed.amount),
      category:
        parsed.type === 'income'
          ? INCOME_CATEGORIES.includes(parsed.category)
            ? parsed.category
            : '其他收入'
          : EXPENSE_CATEGORIES.includes(parsed.category)
            ? parsed.category
            : '其他',
      merchant: parsed.merchant || null,
      note: parsed.note || null,
      bill_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.bill_date || '') ? parsed.bill_date : today(),
      confidence: parsed.confidence || 'high',
    },
  };
}

function buildChatMessages(body) {
  const { message, history = [], ledgerContext } = body || {};
  const context = ledgerContext || `今天日期：${today()}\n（未提供本地账单数据）`;
  const systemPrompt = [
    '你是用户的私人 AI 记账助手，名叫「小账」。你可以基于下面的真实账单数据回答用户关于消费的任何问题，',
    '包括查询、汇总、对比、趋势分析、预算建议、省钱建议等。',
    '回答要求：简洁、直接给结论和数字，使用 ¥ 符号，适合手机上阅读；必要时用简短列表。',
    '如果数据中没有相关记录，如实说明，不要编造数字。',
    '',
    '===== 用户账单数据 =====',
    context,
  ].join('\n');

  const turns = (history || [])
    .slice(-8)
    .map((h) => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.content }));
  turns.push({ role: 'user', content: message });
  return { systemPrompt, turns };
}

// ============ HTTP 层 ============

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', () => resolve(''));
  });
}

function json(res, status, obj) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }

  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  try {
    // 健康检查（腾讯云函数 URL / 控制台健康检查都打这里）
    if (path === '/' || path === '/healthz') {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, ts: Date.now() }));
    }

    // AI 登录状态
    if (path === '/api/check-login') {
      return json(res, 200, checkLogin());
    }

    // 读取请求体
    const raw = await readBody(req);
    let body = {};
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
    }

    // AI 记账识别
    if (path === '/api/ledger/ai/parse' && method === 'POST') {
      try {
        const data = await handleParse(body);
        return json(res, 200, data);
      } catch (e) {
        return json(res, 422, { error: e?.message || 'AI 识别失败' });
      }
    }

    // AI 消费助手（SSE 流式）
    if (path === '/api/ledger/ai/chat' && method === 'POST') {
      if (!body.message) return json(res, 400, { error: '消息不能为空' });
      const { systemPrompt, turns } = buildChatMessages(body);
      res.writeHead(200, {
        ...CORS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      try {
        for await (const chunk of arkStream(systemPrompt, turns)) {
          res.write(`data: ${JSON.stringify({ type: 'text', content: chunk })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      } catch (e) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: e?.message || 'AI 请求失败，请检查 API Key 或网络' })}\n\n`);
      }
      return res.end();
    }

    // 预算同步（best-effort，无需后端存储）
    if (path === '/api/ledger/settings' && method === 'POST') {
      return json(res, 200, { success: true });
    }

    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 500, { error: e?.message || '服务器错误' });
  }
});

const PORT = process.env.PORT || 9000;
server.listen(PORT, '0.0.0.0', () => console.log(`ai-ledger-proxy listening on ${PORT}`));

// 兼容腾讯云「执行方法」字段；Web Server 模式下运行时直接转发端口，不会调用此函数
exports.main_handler = async () => ({
  statusCode: 200,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ok: true, mode: 'web-server' }),
});
