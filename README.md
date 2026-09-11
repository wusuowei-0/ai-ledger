# AI 记账

不用自己记账 —— 截图、发票照片、说一句话，甚至**直接说话（语音记账）**，AI 自动完成记账和分析。
数据默认保存在**手机/浏览器本地 IndexedDB**（PWA），仅自己使用；AI 通过你自己的 DeepSeek Key 在后端运行。

## 功能

- **AI 记账（文字）**：输入「今天吃火锅花了168，三个人AA」→ 自动识别金额 ¥56、类别「餐饮」
- **AI 记账（截图/照片）**：上传微信/支付宝支付截图、发票照片，先本地 OCR 提取文字，再由 AI 识别金额与商家
- **🎙 语音记账**：点麦克风直接说话，自动转成文字再走 AI 识别；AI 助手页也能语音提问
- **首页**：本月支出、今日支出、预算剩余、最近消费
- **统计**：分类占比、每日趋势、近 6 个月对比、账单明细
- **AI 消费助手**：直接问「我这个月花了多少钱」「我最近为什么这么费钱」，基于真实账单数据回答
- **预算管理**：设置每月预算，首页实时显示使用进度
- **PWA 离线**：可「添加到主屏幕」像原生 App，数据存本地，电脑关机也能记账/看统计

## 使用前提（开启 AI 功能，仅需一次）

AI 识别与 AI 聊天走**你自己的 DeepSeek Key**（已内置，OpenAI 兼容接口，无需额外依赖）。
**配好 Key 并重启服务后，AI 立即生效；不配置也能手动记账、看统计、语音转文字（语音转文字是浏览器本地能力，不依赖后端）。**

1. 打开 [DeepSeek 平台](https://platform.deepseek.com/)，在「API Keys」创建一个 Key。
2. 复制项目里的 `.env.example` 为 `.env`，填入：
   ```
   DEEPSEEK_API_KEY=你复制的密钥
   ```
   （也兼容 CodeBuddy Key：用 `CODEBUDDY_API_KEY=...`；想换其他 OpenAI 兼容服务加 `CODEBUDDY_BASE_URL=https://...`）
3. 重启服务（`npm run dev` / `npm run server` / `npm run electron:dev`）。

> 启动日志会打印 `AI 功能: ✅ 已就绪 (deepseek)` 或 `⚠️ 未配置`；App 内「我的」页面也会显示当前状态。
> ⚠️ DeepSeek 是预付费，**账户余额不足会返回 402**，充值后即可使用。
> ⚠️ DeepSeek 的 `deepseek-chat` **不支持直接识别图片**。截图/照片需先点「提取图中文字」（浏览器本地 OCR），再点「AI 识别」。若需要 AI 直接看原图，可换用支持视觉的 OpenAI 兼容模型（如 `gpt-4o`、`qwen-vl`、`moonshot-v1-32k-vision-preview`）。

## 运行方式

### 方式一：浏览器开发模式（推荐日常使用）

```bash
npm install
npm run dev
```

浏览器打开 http://localhost:5173

### 方式二：Electron 桌面应用

```bash
# 开发（自动同时启动 dev server 和 Electron 窗口）
npm run electron:dev

# 或生产模式：先构建，再启动（Electron 会自动拉起后端）
npm run build
npm run electron
```

### 方式三：手机上使用（重点）

#### A. 电脑开机时，手机通过局域网访问（最简单）

1. 电脑上运行 `npm run dev`（或 `npm run build && npm run server`）。
2. 查看电脑局域网 IP（Windows 执行 `ipconfig`，找「IPv4 地址」，如 `192.168.1.100`）。
3. 手机连**同一个 Wi-Fi**，浏览器访问：
   - 开发模式：`http://192.168.1.100:5173`
   - 构建后：`http://192.168.1.100:3000`
4. 浏览器菜单 → **「添加到主屏幕」**，即可像原生 App 一样全屏使用。
   - 记账、统计、AI 识别、AI 聊天都能用（数据存在手机本地 IndexedDB；AI 需要电脑端服务开着）。
   - ⚠️ 因为是 `http`，手机麦克风按钮不可用、Service Worker 不激活（电脑关机时 App 打不开）；离线/语音请走方案 B。

#### B. 真正离线 + 语音（需 HTTPS，推荐长期使用）

Service Worker（离线打开）和浏览器麦克风都**只在 HTTPS 下生效**。把前端部署到一个带 HTTPS 的托管（如 CloudStudio / Vercel / 任意静态托管），手机用 `https` 域名打开并「添加到主屏幕」：

- 电脑关机也能打开 App、记账、看统计（数据在手机本地）。
- 🎙 语音记账按钮可用（浏览器语音识别）。
- AI 识别/聊天因为要连后端，仍需电脑开机；若想 AI 也随时可用，可把后端也一起部署到云端。

#### 手机端怎么用语音记账？

- **Android / 电脑 Chrome、Edge**：直接点记账页输入框右侧的🎙麦克风，说完再点一下停止，文字会自动进输入框，然后点「AI 识别」确认保存。
- **iPhone（Safari）**：iOS 浏览器不支持网页内语音识别。请点输入框唤起键盘，用**键盘上的麦克风（听写）**说话，文字同样会进输入框，再点「AI 识别」即可。
- AI 助手页右上也有麦克风，可语音提问。

## 目录结构

```
server/
  index.ts        # Express + SSE 服务（模板自带聊天 API）
  db.ts           # SQLite 基础（会话/消息表）
  ledger-db.ts    # 账单表 / 设置表 / 统计查询
  ledger-api.ts   # 记账 API + AI 识别 + AI 消费聊天
src/ledger/
  pages/          # 首页 / 记账 / 统计 / AI助手 / 我的
  components/     # 底部导航、账单条目
  api.ts          # 前端 API 封装（含 SSE 流式）
  db.ts           # 本地 IndexedDB 数据层（手机端存储）
  stats.ts        # 汇总/统计/AI 上下文计算（浏览器端）
  useSpeech.ts    # 浏览器语音识别钩子（Web Speech API）
electron/
  main.cjs        # Electron 主进程（自动识别 dev / prod）
server/
  ai.ts           # AI provider（DeepSeek / OpenAI 兼容，原生 fetch）
data/
  chat.db         # SQLite 数据（后端备份，可选）
public/
  sw.js           # Service Worker（PWA 离线）
  manifest.webmanifest  # PWA 配置（可安装到主屏幕）
```

## 常用 API

| 接口 | 说明 |
| --- | --- |
| `GET /api/ledger/summary` | 首页汇总 |
| `GET /api/ledger/stats?month=YYYY-MM` | 统计数据 |
| `GET/POST/PATCH/DELETE /api/ledger/bills` | 账单增删改查 |
| `POST /api/ledger/ai/parse` | AI 识别（text / image base64） |
| `POST /api/ledger/ai/chat` | AI 消费分析（SSE 流式） |
