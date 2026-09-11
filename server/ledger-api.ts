/**
 * 记账 API 路由
 * - 账单增删改查 / 统计
 * - AI 识别（一句话 / 截图、发票图片）
 * - AI 消费分析聊天（SSE 流式）
 */
import type { Express, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { complete, streamChat, ChatTurn } from './ai.js';
import * as ledger from './ledger-db.js';

const EXPENSE_CATEGORIES = ['餐饮', '购物', '交通', '娱乐', '居住', '医疗', '教育', '通讯', '人情', '其他'];
const INCOME_CATEGORIES = ['工资', '奖金', '转账', '退款', '理财收益', '红包', '其他收入'];

// 本地日期 YYYY-MM-DD
function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function thisMonth(): string {
  return today().slice(0, 7);
}

// 从 AI 回复中提取 JSON
function extractJson(text: string): any | null {
  // 优先匹配 ```json ... ```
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

// 安全写入 SSE（响应已结束时不再写，避免抛错）
function safeWrite(res: Response, chunk: string) {
  try {
    if (!res.writableEnded) res.write(chunk);
  } catch {
    /* ignore */
  }
}

// 构建消费数据上下文（给 AI 聊天用）
function buildLedgerContext(): string {
  const month = thisMonth();
  const monthTotal = ledger.getTotalByRange(`${month}-01`, `${month}-31`);
  const todayTotal = ledger.getTotalByRange(today(), today());
  const catStats = ledger.getCategoryStats(month);
  const monthlyTrend = ledger.getMonthlyTrend(6);
  const recentBills = ledger.getBills(undefined, 120);
  const budget = ledger.getSetting('monthly_budget');

  return [
    `今天日期：${today()}`,
    `本月（${month}）总支出：¥${monthTotal.toFixed(2)}`,
    `今日支出：¥${todayTotal.toFixed(2)}`,
    budget ? `每月预算：¥${budget}，本月剩余：¥${(Number(budget) - monthTotal).toFixed(2)}` : '用户尚未设置预算',
    `本月分类统计：${JSON.stringify(catStats)}`,
    `近6个月支出趋势：${JSON.stringify(monthlyTrend)}`,
    `最近账单明细（最多120条）：${JSON.stringify(recentBills.map(b => ({
      日期: b.bill_date, 金额: b.amount, 类别: b.category, 商家: b.merchant, 备注: b.note, 类型: b.type,
    })))}`,
  ].join('\n');
}

export function registerLedgerRoutes(app: Express) {
  // ============= 账单 CRUD =============

  // 列表：?month=YYYY-MM 或 ?limit=N
  app.get('/api/ledger/bills', (req: Request, res: Response) => {
    try {
      const month = req.query.month as string | undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      res.json({ bills: ledger.getBills(month, limit) });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '获取账单失败' });
    }
  });

  app.post('/api/ledger/bills', (req: Request, res: Response) => {
    try {
      const { type = 'expense', amount, category, merchant, note, bill_date, source = 'manual' } = req.body;
      if (!amount || Number(amount) <= 0) return res.status(400).json({ error: '金额必须大于 0' });
      const bill = ledger.createBill({
        id: uuidv4(),
        type,
        amount: Number(amount),
        category: category || '其他',
        merchant: merchant || null,
        note: note || null,
        bill_date: bill_date || today(),
        source,
        created_at: new Date().toISOString(),
      });
      res.json({ bill });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '创建账单失败' });
    }
  });

  app.patch('/api/ledger/bills/:id', (req: Request, res: Response) => {
    try {
      const ok = ledger.updateBill(req.params.id, req.body);
      if (!ok) return res.status(404).json({ error: '账单不存在' });
      res.json({ success: true, bill: ledger.getBill(req.params.id) });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '更新账单失败' });
    }
  });

  app.delete('/api/ledger/bills/:id', (req: Request, res: Response) => {
    try {
      const ok = ledger.deleteBill(req.params.id);
      if (!ok) return res.status(404).json({ error: '账单不存在' });
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '删除账单失败' });
    }
  });

  // ============= 汇总 & 统计 =============

  app.get('/api/ledger/summary', (req: Request, res: Response) => {
    try {
      const month = thisMonth();
      const monthTotal = ledger.getTotalByRange(`${month}-01`, `${month}-31`);
      const todayTotal = ledger.getTotalByRange(today(), today());
      const budgetStr = ledger.getSetting('monthly_budget');
      const budget = budgetStr ? Number(budgetStr) : null;
      res.json({
        month,
        monthTotal,
        todayTotal,
        budget,
        budgetLeft: budget !== null ? budget - monthTotal : null,
        recentBills: ledger.getBills(undefined, 10),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '获取汇总失败' });
    }
  });

  app.get('/api/ledger/stats', (req: Request, res: Response) => {
    try {
      const month = (req.query.month as string) || thisMonth();
      const byCategory = ledger.getCategoryStats(month);
      const dailyTrend = ledger.getDailyTrend(`${month}-01`, `${month}-31`);
      const monthlyTrend = ledger.getMonthlyTrend(6);
      const monthTotal = ledger.getTotalByRange(`${month}-01`, `${month}-31`);
      res.json({ month, monthTotal, byCategory, dailyTrend, monthlyTrend });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || '获取统计失败' });
    }
  });

  // ============= 设置 =============

  app.get('/api/ledger/settings', (_req: Request, res: Response) => {
    res.json({ monthly_budget: ledger.getSetting('monthly_budget') });
  });

  app.post('/api/ledger/settings', (req: Request, res: Response) => {
    const { monthly_budget } = req.body;
    if (monthly_budget !== undefined) ledger.setSetting('monthly_budget', String(monthly_budget));
    res.json({ success: true });
  });

  // ============= AI 识别记账 =============
  // body: { text?: string, image?: string(dataURL) }
  app.post('/api/ledger/ai/parse', async (req: Request, res: Response) => {
    const { text, image } = req.body;
    if (!text && !image) return res.status(400).json({ error: '请提供文字描述或图片' });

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

    try {
      const userPrompt = image
        ? (text ? `用户补充说明：${text}` : '请从这张图片中提取记账信息')
        : `请从这句话中提取记账信息：${text}`;

      console.log('[Ledger AI] parse:', text ? text.slice(0, 80) : '(image)');
      const output = await complete(systemPrompt, userPrompt, { json: true, image: image || undefined });
      console.log('[Ledger AI] output:', output.slice(0, 300));

      const parsed = extractJson(output);
      if (!parsed || parsed.error || !parsed.amount) {
        return res.status(422).json({ error: parsed?.error || 'AI 未能识别出有效的记账信息，请补充描述' });
      }

      res.json({
        parsed: {
          type: parsed.type === 'income' ? 'income' : 'expense',
          amount: Number(parsed.amount),
          category: parsed.type === 'income'
            ? (INCOME_CATEGORIES.includes(parsed.category) ? parsed.category : '其他收入')
            : (EXPENSE_CATEGORIES.includes(parsed.category) ? parsed.category : '其他'),
          merchant: parsed.merchant || null,
          note: parsed.note || null,
          bill_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.bill_date || '') ? parsed.bill_date : today(),
          confidence: parsed.confidence || 'high',
        },
      });
    } catch (e: any) {
      console.error('[Ledger AI] parse error:', e);
      res.status(500).json({ error: e?.message || 'AI 识别失败，请检查 API Key 或网络' });
    }
  });

  // ============= AI 消费分析聊天（SSE） =============
  // body: { message: string, history?: Array<{role, content}> }
  app.post('/api/ledger/ai/chat', async (req: Request, res: Response) => {
    const { message, history = [], ledgerContext } = req.body;
    if (!message) return res.status(400).json({ error: '消息不能为空' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const context = ledgerContext || buildLedgerContext();

    const systemPrompt = [
      '你是用户的私人 AI 记账助手，名叫「小账」。你可以基于下面的真实账单数据回答用户关于消费的任何问题，',
      '包括查询、汇总、对比、趋势分析、预算建议、省钱建议等。',
      '回答要求：简洁、直接给结论和数字，使用 ¥ 符号，适合手机上阅读；必要时用简短列表。',
      '如果数据中没有相关记录，如实说明，不要编造数字。',
      '',
      '===== 用户账单数据 =====',
      context,
    ].join('\n');

    // 拼接历史对话（最近 8 轮）作为 turns
    const turns: ChatTurn[] = (history as Array<{ role: string; content: string }>)
      .slice(-8)
      .map(h => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.content }));
    turns.push({ role: 'user', content: message });

    try {
      for await (const chunk of streamChat(systemPrompt, turns)) {
        safeWrite(res, `data: ${JSON.stringify({ type: 'text', content: chunk })}\n\n`);
      }
      safeWrite(res, `data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
    } catch (e: any) {
      console.error('[Ledger AI] chat error:', e);
      safeWrite(res, `data: ${JSON.stringify({ type: 'error', message: e?.message || 'AI 请求失败，请检查 API Key 或网络' })}\n\n`);
      res.end();
    }
  });
}
