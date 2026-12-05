// ============================================================================
//  记账 AI 代理 —— Cloudflare Worker 版（免费、免实名、国内访问稳）
//  只负责把"一句话/截图 → 结构化账单"和"AI 消费聊天"转发给火山方舟(Ark)。
//  账单数据始终存在用户手机本地（IndexedDB），本 Worker 不存储任何用户数据。
//
//  环境变量（在 Cloudflare 控制台设置，或 wrangler.toml / wrangler secret）：
//    ARK_API_KEY   你的方舟 Key（敏感，建议用 secret）
//    ARK_BASE_URL  https://ark.cn-beijing.volces.com/api/v3
//    ARK_MODEL     doubao-seed-2-1-pro-260628（需控制台已开通）
// ============================================================================

const EXPENSE_CATEGORIES = ['餐饮', '购物', '交通', '娱乐', '居住', '医疗', '教育', '通讯', '人情', '其他'];
const INCOME_CATEGORIES = ['工资', '奖金', '转账', '退款', '理财收益', '红包', '其他收入'];
const AI_TIMEOUT_MS = 120000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

function cfg(env) {
  const ARK_API_KEY = (env && (env.ARK_API_KEY || env.DEEPSEEK_API_KEY)) || '';
  const ARK_BASE_URL = ((env && (env.ARK_BASE_URL || env.DEEPSEEK_BASE_URL)) || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '');
  const ARK_MODEL = (env && (env.ARK_MODEL || env.DEEPSEEK_MODEL)) || 'doubao-seed-2-1-pro-260628';
  const IS_ARK = ARK_BASE_URL.includes('volces.com');
  return { ARK_API_KEY, ARK_BASE_URL, ARK_MODEL, IS_ARK };
}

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

// 从 AI 输出中提取 JSON 数组（兼容：纯数组 / 代码围栏包裹的数组 / 单对象 / 对象里嵌 items 数组）
function extractJsonList(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const arrMatch = candidate.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const arr = JSON.parse(arrMatch[0]);
      if (Array.isArray(arr)) return arr.filter((x) => x && typeof x === 'object');
    } catch {
      /* 落到下面的单对象兜底 */
    }
  }
  const single = extractJson(candidate);
  if (single) {
    const inner = single.items || single.bills || single.transactions;
    if (Array.isArray(inner)) return inner.filter((x) => x && typeof x === 'object');
    return [single];
  }
  return [];
}

// 把 AI 原始输出归一化成 ParsedBill 结构（校验类别、日期、金额）
function normalizeParsed(item) {
  const isIncome = item.type === 'income';
  return {
    type: isIncome ? 'income' : 'expense',
    amount: Number(item.amount),
    category: isIncome
      ? INCOME_CATEGORIES.includes(item.category)
        ? item.category
        : '其他收入'
      : EXPENSE_CATEGORIES.includes(item.category)
        ? item.category
        : '其他',
    merchant: item.merchant || null,
    note: item.note || null,
    bill_date: /^\d{4}-\d{2}-\d{2}$/.test(item.bill_date || '') ? item.bill_date : today(),
    confidence: item.confidence || 'high',
  };
}

function supportsVision(model) {
  return /vision|vl|gpt-4o|qwen-vl|multimodal|seed/i.test(model || '');
}

// 统一收集请求里的图片：优先取 images 数组，兼容旧的单张 image 字段
// 最多 6 张（再多会拖慢识别并可能超出模型上下文）
const MAX_IMAGES = 6;
function collectImages(body) {
  const raw = Array.isArray(body?.images) ? body.images : body?.image ? [body.image] : [];
  return raw.filter((u) => typeof u === 'string' && u.startsWith('data:image')).slice(0, MAX_IMAGES);
}

// 一次性补全（记账识别）
// opts.images 支持多张图片（一次上传多张截图，AI 综合识别）
async function arkComplete(c, system, user, opts) {
  const messages = [{ role: 'system', content: system }];
  const images = (opts.images || (opts.image ? [opts.image] : [])).filter(Boolean);
  if (images.length && supportsVision(c.ARK_MODEL)) {
    const parts = images.map((url) => ({ type: 'image_url', image_url: { url } }));
    const hint =
      images.length > 1 ? `（共 ${images.length} 张图片，请综合全部图片提取）` : '';
    parts.push({ type: 'text', text: `${user || '请从图片中提取记账信息'}${hint}` });
    messages.push({ role: 'user', content: parts });
  } else if (images.length) {
    throw new Error(
      `当前模型（${c.ARK_MODEL}）不支持图片识别。请在环境变量把 ARK_MODEL 换成支持视觉的模型（如 doubao-seed-...-vision）。`,
    );
  } else {
    messages.push({ role: 'user', content: user });
  }

  const body = {
    model: c.ARK_MODEL,
    messages,
    temperature: opts.json ? 0.2 : 0.4,
    stream: false,
  };
  if (c.IS_ARK) body.thinking = { type: 'disabled' };

  const res = await fetch(`${c.ARK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.ARK_API_KEY}` },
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
async function* arkStream(c, system, turns) {
  const messages = [{ role: 'system', content: system }, ...turns.map((t) => ({ role: t.role, content: t.content }))];
  const res = await fetch(`${c.ARK_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.ARK_API_KEY}` },
    body: JSON.stringify({
      model: c.ARK_MODEL,
      messages,
      temperature: 0.4,
      stream: true,
      ...(c.IS_ARK ? { thinking: { type: 'disabled' } } : {}),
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

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function handleCheckLogin(c) {
  const ok = !!c.ARK_API_KEY;
  return json(200, {
    isLoggedIn: ok,
    provider: ok ? 'ark' : 'none',
    method: 'env',
    apiKey: ok ? c.ARK_API_KEY.slice(0, 6) + '****' + c.ARK_API_KEY.slice(-4) : undefined,
  });
}

// ============================================================================
//  用户账号 + 账单云同步（Cloudflare D1，免费 5GB）
//  表：users（账号）/ sessions（登录令牌）/ bills（账单，deleted 为软删除标记）
// ============================================================================
let tablesReady = null;
function ensureTables(db) {
  if (!tablesReady) {
    tablesReady = db
      .batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL, created_at TEXT NOT NULL)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS bills (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT, amount REAL,
          category TEXT, merchant TEXT, note TEXT, bill_date TEXT, source TEXT,
          created_at TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_bills_user ON bills(user_id)`),
      ])
      .catch((e) => {
        tablesReady = null;
        throw e;
      });
  }
  return tablesReady;
}

function hexBuf(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  return hexBuf(await crypto.subtle.digest('SHA-256', data));
}

function randomToken() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return hexBuf(buf);
}

async function getUserByToken(db, request) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const row = await db
    .prepare(`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`)
    .bind(token)
    .first();
  return row || null;
}

async function handleRegister(env, body) {
  const name = String(body?.username || '').trim();
  const password = String(body?.password || '');
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,20}$/.test(name)) {
    return json(400, { error: '用户名需 2-20 位（字母/数字/下划线/中文）' });
  }
  if (password.length < 6) return json(400, { error: '密码至少 6 位' });
  await ensureTables(env.DB);
  const exists = await env.DB.prepare(`SELECT id FROM users WHERE username = ?`).bind(name).first();
  if (exists) return json(409, { error: '用户名已被注册' });
  const salt = randomToken().slice(0, 16);
  const hash = await hashPassword(password, salt);
  const id = crypto.randomUUID();
  const token = randomToken();
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO users (id, username, password_hash, created_at) VALUES (?,?,?,?)`).bind(id, name, `${salt}:${hash}`, now),
    env.DB.prepare(`INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)`).bind(token, id, now),
  ]);
  return json(200, { token, username: name });
}

async function handleLogin(env, body) {
  const name = String(body?.username || '').trim();
  const password = String(body?.password || '');
  if (!name || !password) return json(400, { error: '请输入用户名和密码' });
  await ensureTables(env.DB);
  const user = await env.DB.prepare(`SELECT id, password_hash FROM users WHERE username = ?`).bind(name).first();
  if (!user) return json(401, { error: '用户名或密码错误' });
  const [salt, hash] = String(user.password_hash).split(':');
  if (!salt || !hash || (await hashPassword(password, salt)) !== hash) {
    return json(401, { error: '用户名或密码错误' });
  }
  const token = randomToken();
  // 注意：D1 的 prepare().bind() 本身不会执行 SQL，必须显式调用 .run()。
  // 漏掉 .run() 会导致"幽灵令牌"：登录返回 200 但会话没入库，之后所有请求都 401。
  await env.DB.prepare(`INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)`)
    .bind(token, user.id, new Date().toISOString())
    .run();
  return json(200, { token, username: name });
}

async function handleLogout(env, request) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (token) {
    await ensureTables(env.DB);
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
  }
  return json(200, { success: true });
}

async function handleSyncPull(env, user) {
  await ensureTables(env.DB);
  const rows = await env.DB
    .prepare(`SELECT id, type, amount, category, merchant, note, bill_date, source, created_at, updated_at, deleted FROM bills WHERE user_id = ?`)
    .bind(user.id)
    .all();
  return json(200, { bills: rows.results || [] });
}

async function handleSyncPush(env, user, body) {
  const bills = Array.isArray(body?.bills) ? body.bills : [];
  if (!bills.length) return json(200, { saved: 0 });
  await ensureTables(env.DB);
  const now = new Date().toISOString();
  const stmts = bills.slice(0, 500).map((b) =>
    env.DB.prepare(
      `INSERT INTO bills (id, user_id, type, amount, category, merchant, note, bill_date, source, created_at, updated_at, deleted)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(id) DO UPDATE SET type=excluded.type, amount=excluded.amount, category=excluded.category,
         merchant=excluded.merchant, note=excluded.note, bill_date=excluded.bill_date, source=excluded.source,
         updated_at=excluded.updated_at, deleted=0`,
    ).bind(
      String(b.id || ''),
      user.id,
      b.type === 'income' ? 'income' : 'expense',
      Number(b.amount) || 0,
      String(b.category || '其他'),
      b.merchant || null,
      b.note || null,
      /^\d{4}-\d{2}-\d{2}$/.test(b.bill_date || '') ? b.bill_date : today(),
      String(b.source || 'manual'),
      b.created_at || now,
      now,
    ),
  );
  await env.DB.batch(stmts);
  return json(200, { saved: stmts.length });
}

async function handleSyncDelete(env, user, body) {
  const ids = Array.isArray(body?.ids) ? body.ids.map((x) => String(x)).filter(Boolean) : [];
  if (!ids.length) return json(200, { deleted: 0 });
  await ensureTables(env.DB);
  const now = new Date().toISOString();
  const stmts = ids.map((id) =>
    env.DB.prepare(
      `INSERT INTO bills (id, user_id, updated_at, deleted) VALUES (?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET deleted=1, updated_at=excluded.updated_at`,
    ).bind(id, user.id, now),
  );
  await env.DB.batch(stmts);
  return json(200, { deleted: ids.length });
}

async function handleParse(c, body) {
  const { text } = body || {};
  const images = collectImages(body);
  if (!text && !images.length) return json(400, { error: '请提供文字描述或图片' });

  const systemPrompt = [
    '你是一个记账信息提取助手。你的唯一任务是从用户提供的消费描述或图片（支付截图、发票、账单短信）中提取记账信息。',
    `支出类别：${EXPENSE_CATEGORIES.join('、')}。`,
    `收入类别：${INCOME_CATEGORIES.join('、')}。`,
    '如果是收款、转账、退款、工资、奖金、红包、理财收益等进账，type 设为 "income"，否则为 "expense"。',
    `今天日期是 ${today()}。如果没有明确日期，使用今天。`,
    '注意：如果描述中包含 AA/平摊，金额应为用户自己承担的部分（如"168三人AA"则金额为56）。',
    '你必须只输出一个 JSON 对象，不要输出任何其他内容，格式如下：',
    '{"amount": 数字, "category": "类别", "merchant": "商家名或null", "note": "简短备注", "bill_date": "YYYY-MM-DD", "type": "expense或income", "confidence": "high或low"}',
    '如果完全无法识别出金额，输出 {"error": "无法识别"}。',
  ].join('\n');

  try {
    const userPrompt = images.length
      ? text
        ? `用户补充说明：${text}`
        : '请从这张图片中提取记账信息'
      : `请从这句话中提取记账信息：${text}`;

    const output = await arkComplete(c, systemPrompt, userPrompt, { json: true, images });
    const parsed = extractJson(output);
    if (!parsed || parsed.error || !parsed.amount) {
      return json(422, { error: parsed?.error || 'AI 未能识别出有效的记账信息，请补充描述' });
    }
    return json(200, { parsed: normalizeParsed(parsed) });
  } catch (e) {
    return json(500, { error: e?.message || 'AI 识别失败，请检查 API Key 或网络' });
  }
}

// 批量识别：一张账单截图（如月账单列表）→ 多条草稿
async function handleParseMulti(c, body) {
  const { text } = body || {};
  const images = collectImages(body);
  if (!text && !images.length) return json(400, { error: '请提供文字描述或图片' });

  const systemPrompt = [
    '你是一个记账信息提取助手。你的任务是从用户提供的消费描述或图片（支付截图、账单列表、发票、银行短信）中提取【所有】可以记账的交易。',
    '如果图片是一份账单列表（如微信/支付宝的月账单），必须把列表中每一笔交易都提取为一条记录，不要遗漏。',
    '如果用户提供了多张图片，请把每张图片里的交易都提取出来，放在同一个数组里（不要因为图片多就只提取第一张）。',
    '只提取具体的单笔交易，不要输出合计、小结、统计类的行。',
    `支出类别：${EXPENSE_CATEGORIES.join('、')}。`,
    `收入类别：${INCOME_CATEGORIES.join('、')}。`,
    '收款、转账、退款、工资、奖金、红包、理财收益等进账，type 设为 "income"，否则为 "expense"。',
    `今天日期是 ${today()}。每笔交易用图片中各自的日期；没有日期的用今天。`,
    '注意：如果描述中包含 AA/平摊，金额应为用户自己承担的部分（如"168三人AA"则金额为56）。',
    '你必须只输出一个 JSON 数组，不要输出任何其他内容，每个元素格式如下：',
    '{"amount": 数字, "category": "类别", "merchant": "商家名或null", "note": "简短备注", "bill_date": "YYYY-MM-DD", "type": "expense或income", "confidence": "high或low"}',
    '如果完全无法识别出任何交易，输出 []。',
  ].join('\n');

  try {
    const userPrompt = images.length
      ? text
        ? `用户补充说明：${text}`
        : '请提取这些图片中所有可以记账的交易'
      : `请提取这句话中所有可以记账的交易：${text}`;

    const output = await arkComplete(c, systemPrompt, userPrompt, { json: true, images });
    const list = extractJsonList(output);
    const parsed = list
      .filter((item) => item && !item.error && Number(item.amount) > 0)
      .map(normalizeParsed);
    if (!parsed.length) {
      return json(422, { error: 'AI 未能从这些图片/这段话里识别出有效交易，请换更清晰的截图或补充描述' });
    }
    return json(200, { parsed });
  } catch (e) {
    return json(500, { error: e?.message || 'AI 识别失败，请检查 API Key 或网络' });
  }
}

function handleChat(c, body) {
  const { message, history = [], ledgerContext } = body || {};
  if (!message) return json(400, { error: '消息不能为空' });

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

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of arkStream(c, systemPrompt, turns)) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'text', content: chunk })}\n\n`));
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`));
      } catch (e) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'error', message: e?.message || 'AI 请求失败，请检查 API Key 或网络' })}\n\n`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    // CORS 预检
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const c = cfg(env);

    // ===== 账号认证 =====
    if (path.includes('/api/auth/register') && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return await handleRegister(env, body);
    }
    if (path.includes('/api/auth/login') && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return await handleLogin(env, body);
    }
    if (path.includes('/api/auth/logout') && method === 'POST') {
      return await handleLogout(env, request);
    }
    if (path.includes('/api/auth/me') && method === 'GET') {
      const user = env.DB ? await getUserByToken(env.DB, request) : null;
      return user ? json(200, { username: user.username }) : json(401, { error: '未登录' });
    }

    // ===== 账单云同步（需登录） =====
    if (path.includes('/api/sync/') && env.DB) {
      const user = await getUserByToken(env.DB, request);
      if (!user) return json(401, { error: '请先登录' });
      const body = await request.json().catch(() => ({}));
      if (path.includes('/api/sync/pull') && method === 'GET') return await handleSyncPull(env, user);
      if (path.includes('/api/sync/push') && method === 'POST') return await handleSyncPush(env, user, body);
      if (path.includes('/api/sync/delete') && method === 'POST') return await handleSyncDelete(env, user, body);
    }
    if (path.includes('/api/sync/') && !env.DB) {
      return json(500, { error: '云端数据库未绑定，请检查 D1 配置' });
    }

    if (path.includes('/api/check-login') && method === 'GET') return handleCheckLogin(c);

    // 注意：parse-multi 必须放在 parse 之前（includes 前缀匹配）
    if (path.includes('/api/ledger/ai/parse-multi') && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return await handleParseMulti(c, body);
    }

    if (path.includes('/api/ledger/ai/parse') && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return await handleParse(c, body);
    }

    if (path.includes('/api/ledger/ai/chat') && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return handleChat(c, body);
    }

    if (path.includes('/api/ledger/settings') && method === 'POST') {
      return json(200, { success: true });
    }

    // 非 API 请求交给 Cloudflare Pages 静态资源服务
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return json(404, { error: 'not found' });
  },
};
