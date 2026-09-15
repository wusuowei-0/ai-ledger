# ai-ledger · AI 记账 PWA

> 说一句话、拍张截图、按一下麦克风 —— AI 自动把它变成一条结构化账单。
> 数据只存在你自己的设备上，不上传服务器。

🔗 **在线体验**：https://ai-ledger-end.pages.dev （移动端 Chrome/Safari 打开 → 添加到主屏幕）

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![PWA](https://img.shields.io/badge/PWA-offline--first-5A0FC8)](https://web.dev/progressive-web-apps/)

---

## 它解决什么问题

记账类 App 最大的敌人不是功能少，而是**记一条太麻烦**：打开 App → 选分类 → 填金额 → 写备注 → 保存，五步做完已经不想记了。

而真实的记账场景里，用户脑子里的信息往往是**一句自然语言**（"昨天打车 23 块"）或**一张支付截图**。ai-ledger 的定位就是把这个转化过程交给 LLM：

**自然语言 / 截图 / 语音 → LLM 结构化输出 → 用户确认 → 落库**

分类、金额、日期、商家全部自动填好，用户只需要确认或微调，把 5 步压缩成 1 步。

## 核心功能

| 功能 | 说明 |
| --- | --- |
| **文字记账** | 输入「今天吃火锅花了 168，三个人 AA」→ 自动解析出金额 ¥56、分类「餐饮」 |
| **截图 / 发票识别** | 上传微信/支付宝支付截图、发票照片，先**浏览器本地 OCR** 提取文字，再交给 LLM 解析 |
| **语音记账** | Web Speech API 语音转文字，结果自动进入解析流程 |
| **AI 消费助手** | 基于真实账单数据回答「我上个月为什么花这么多」，**SSE 流式输出**，逐字显示 |
| **统计看板** | 分类占比、每日趋势、近 6 个月对比、账单明细 |
| **预算管理** | 设置月度预算，首页实时显示剩余额度 |
| **离线优先 PWA** | 可添加到主屏幕，断网可用；数据在本地，服务端宕机也不影响记账 |

## 架构设计

```
┌──────────────────────── 用户设备（隐私边界） ────────────────────────┐
│                                                                     │
│   React PWA (Vite + TypeScript)                                     │
│   ├── pages/            首页 / 记账 / 统计 / AI助手 / 我的            │
│   ├── db.ts             IndexedDB 数据层 ← 所有账单数据存这里          │
│   ├── useOCR.ts         Tesseract.js 本地 OCR ← 图片不出设备           │
│   └── api.ts            fetch 封装 / SSE 流式解析                     │
│                                                                     │
│   存储：IndexedDB（账单）+ localStorage（偏好）                       │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ HTTPS（仅转发文本，不带用户数据）
                                ▼
┌──────────────── Cloudflare Workers（无状态 · 边缘节点） ───────────────┐
│  worker.mjs                                                          │
│  ├── 构造 Prompt（分类字典 + 当前日期注入）                            │
│  ├── extractJson()      解析并容错 LLM 输出 ★                          │
│  ├── SSE 转发           流式对话逐段回传                               │
│  └── 不持久化任何用户数据（无状态代理）                                 │
└───────────────────────────────┬─────────────────────────────────────┘
                                ▼
                    火山方舟 Ark / 豆包（或任意 OpenAI 兼容模型）
```

**三个关键的架构取舍：**

1. **账单数据存本地而非服务端** —— 记账是高度隐私的数据，存服务端就要承担泄露风险；同时 PWA + IndexedDB 让 App 断网可用、零服务器成本。代价是多设备同步需要额外设计（Roadmap 中的 D1 方案）。
2. **后端做成无状态代理** —— Worker 只做「拼 Prompt → 转发 → 解析」，不碰用户数据。这让它可以部署在免费额度上，且服务端被攻破也没有数据可泄露。
3. **OCR 放在客户端** —— Tesseract.js 在浏览器里识别图片，**图片本身不上传**，只有识别出的文字参与后续流程。

## 工程亮点：怎么处理「不听话」的 AI 输出

这是整个项目里最值得展开讲的部分。LLM 不是 API，它的返回值**不保证格式**：可能裹在 ` ```json ` 代码块里，可能前后带一句「好的，这是解析结果：」，也可能直接返回一段自然语言。如果直接 `JSON.parse()`，线上就会出现随机崩溃。

项目里用三层防护解决（`cloudflare/worker.mjs`）：

```js
function extractJson(text) {
  // 第 1 层：剥离 markdown 代码块围栏
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  // 第 2 层：从噪声中正则提取第一个 JSON 对象
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  // 第 3 层：解析失败返回 null，不抛异常
  try {
    return JSON.parse(objMatch[0]);
  } catch {
    return null;
  }
}
```

```js
// 调用侧：解析失败不等于流程失败，降级为让用户手动填写
const parsed = extractJson(modelOutput);
if (!parsed) return json(200, { ok: false, fallback: 'manual' });
```

配套的设计还有：

- **Prompt 侧约束**：把分类枚举写死在 system prompt 里，并注入当天日期，减少模型自由发挥的空间；解析类请求用 `temperature: 0.2` 换取确定性。
- **数据状态分离**：`ParsedBill`（AI 草稿，带 `confidence` 置信度）与 `Bill`（用户确认后的正式记录，带 `id`/`created_at`）是两个类型。**AI 的输出永远是草稿，用户确认才成为数据** —— 这条原则让「AI 出错」不会污染账本。
- **前端可修正**：解析结果直接回填到表单，用户改完再保存，而不是让用户重来一遍。

> 这套「约束输出 → 校验输出 → 失败降级 → 人工兜底」的链路，是把大模型接进真实业务时必须具备的工程能力，也是我在这个项目里最花心思的部分。

## 其他技术要点

| 要点 | 实现 |
| --- | --- |
| **流式对话** | 用 `fetch` + `ReadableStream` 读取 SSE，按 `\n\n` 切分事件、逐步回调渲染，实现打字机效果 |
| **离线可用** | Service Worker 缓存应用外壳 + IndexedDB 存数据，断网仍可查账记账 |
| **部署零成本** | `vite build` 后把 `worker.mjs` 输出为 `dist/_worker.js`，前端与后端 API 在 Cloudflare Pages 上一体化部署 |
| **密钥安全** | API Key 通过 `wrangler secret` 注入 Worker 环境变量，**不进代码仓库**（`.env` 已在 `.gitignore` 中） |
| **多端复用** | 数据层（`db.ts`）、API 层（`api.ts`）、类型层（`types.ts`）与 UI 解耦，同一套逻辑跑在浏览器 PWA 和 Electron 桌面端 |

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 18、TypeScript 5、Vite 5、React Router 7、TDesign、Tailwind CSS |
| 数据 | IndexedDB（账单）、localStorage（偏好） |
| AI | 火山方舟 Ark / 豆包大模型（兼容任意 OpenAI 格式接口）、Prompt 工程、结构化输出校验 |
| OCR / 语音 | Tesseract.js（本地 OCR）、Web Speech API |
| 后端 | Cloudflare Workers（无状态 API 代理）、SSE |
| 工程 | Git、ESLint、TypeScript 类型检查、npm scripts 构建流水线 |

## 本地运行

```bash
npm install
npm run dev          # 前端 http://localhost:5173 + 本地后端 http://localhost:3000
```

AI 功能需要配置模型 Key（二选一）：

```bash
# .env
ARK_API_KEY=你的火山方舟 Key
# 或任意 OpenAI 兼容服务
DEEPSEEK_API_KEY=sk-xxx
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

> 不配置 Key 也能使用：手动记账、统计、语音转文字（浏览器本地能力）全部可用，只有 AI 识别与 AI 对话不可用。

## 部署

```bash
npm run build        # 构建前端，并把 worker.mjs 输出为 dist/_worker.js
npx wrangler pages deploy dist
```

在 Cloudflare 控制台为 Worker 配置环境变量（`ARK_API_KEY` 请用 secret 方式设置）。

## 目录结构

```
src/
├── App.tsx                 路由入口
├── config.ts               运行时配置
└── ledger/
    ├── types.ts            数据模型：Bill / ParsedBill / Summary / Stats
    ├── db.ts               IndexedDB 数据层（账单增删改查、排序、待同步队列）
    ├── api.ts              API 封装（fetch + SSE 流式解析）
    ├── stats.ts            统计计算（月度汇总、分类占比、AI 上下文构造）
    ├── useOCR.ts           本地 OCR Hook
    ├── auth.ts             登录态管理
    ├── pages/              5 个页面：首页 / 记账 / 统计 / AI助手 / 我的
    └── components/         TabBar、BillItem、InstallPrompt
cloudflare/
├── worker.mjs              AI 代理：Prompt 构造、输出解析容错、SSE 转发
└── wrangler.toml           Cloudflare 部署配置
public/
├── sw.js                   Service Worker（离线缓存）
└── manifest.json           PWA 配置
```

## Roadmap

- [ ] 为 LLM 输出解析层补充单元测试，覆盖非标准返回格式
- [ ] GitHub Actions CI：类型检查 + 构建 + 测试自动化
- [ ] 引入 D1 实现多设备同步与冲突合并
- [ ] 账单解析准确率评测集（构造标注样本，量化模型效果）

## 说明

本项目为个人独立项目：需求设计、架构选型、验收标准与部署运维由我负责，编码过程中大量使用 AI 编程工具辅助生成，并对生成结果逐层审读、调试与修改。

---

**作者**：[wusuowei-0](https://github.com/wusuowei-0) · 河北金融学院 计算机科学与技术
