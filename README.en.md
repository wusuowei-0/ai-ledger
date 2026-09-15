# ai-ledger · AI-Powered Expense Tracker (PWA)

> Say it, snap it, speak it — AI turns it into a structured expense record.
> Your data never leaves your device.

🔗 **Live Demo**: https://ai-ledger-end.pages.dev (open in mobile Chrome/Safari → "Add to Home Screen")

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![PWA](https://img.shields.io/badge/PWA-offline--first-5A0FC8)](https://web.dev/progressive-web-apps/)

---

## The Problem

The biggest enemy of any expense-tracking app isn't missing features — it's **friction**. Open app → pick a category → type the amount → add a note → save. Five steps later, users have already given up.

But in real life, the information is usually just **one sentence** ("took a taxi yesterday, 23 yuan") or **one screenshot** (a payment confirmation). ai-ledger hands that transformation to an LLM:

**Natural language / screenshot / voice → LLM structured output → user confirmation → persisted locally**

Amount, category, date and merchant are filled in automatically. The user only confirms or tweaks — five steps collapsed into one.

## Features

| Feature | Description |
| --- | --- |
| **Text-to-expense** | Type "hotpot with friends, 168 total, split 3 ways" → parsed as ¥56, category "Dining" |
| **Screenshot / invoice parsing** | Upload a WeChat/Alipay payment screenshot or invoice photo; text is extracted by **on-device OCR** first, then parsed by the LLM |
| **Voice input** | Speech-to-text via Web Speech API, feeding directly into the parsing pipeline |
| **AI spending assistant** | Answers "why did I spend so much last month" using real ledger data, **streamed token by token (SSE)** |
| **Analytics** | Category breakdown, daily trends, 6-month comparison, transaction detail |
| **Budget tracking** | Monthly budget with real-time remaining balance on the home screen |
| **Offline-first PWA** | Installable to home screen, works offline; local data means a server outage never blocks bookkeeping |

## Architecture

```
┌─────────────────────── User Device (privacy boundary) ──────────────────────┐
│                                                                             │
│   React PWA (Vite + TypeScript)                                             │
│   ├── pages/            Home / Add / Stats / AI Chat / Profile              │
│   ├── db.ts             IndexedDB layer ← all expense data lives here       │
│   ├── useOCR.ts         On-device OCR via Tesseract.js ← images never leave │
│   └── api.ts            fetch wrapper + SSE stream parsing                  │
│                                                                             │
│   Storage: IndexedDB (bills) + localStorage (preferences)                   │
└──────────────────────────────────┬──────────────────────────────────────────┘
                                   │ HTTPS (text only, no user data)
                                   ▼
┌──────────────── Cloudflare Workers (stateless · edge runtime) ──────────────┐
│  worker.mjs                                                                 │
│  ├── Prompt construction (category enum + current date injection)           │
│  ├── extractJson()      parse & recover malformed LLM output ★              │
│  ├── SSE relay          stream chat tokens back to the client               │
│  └── Stores nothing — a pure stateless proxy                                │
└──────────────────────────────────┬──────────────────────────────────────────┘
                                   ▼
                    Volcengine Ark / Doubao (or any OpenAI-compatible model)
```

**Three deliberate architecture trade-offs:**

1. **Local-first storage instead of a server database** — expense data is highly sensitive; keeping it server-side adds breach liability. IndexedDB + PWA also delivers offline capability and near-zero infrastructure cost. The trade-off is that multi-device sync needs separate design (see Roadmap).
2. **Backend as a stateless proxy** — the Worker only builds prompts, forwards requests, and parses responses. It never touches user data, so it fits comfortably in free-tier limits and there is nothing to leak if it were compromised.
3. **OCR on the client** — Tesseract.js runs in the browser, so **the image itself is never uploaded**; only the extracted text enters the pipeline.

## Engineering Highlight: Handling Unreliable LLM Output

This is the part of the project I care about most. An LLM is not an API — its output is **not format-guaranteed**. It may wrap JSON in a ` ```json ` fence, prepend "Sure, here's the result:", or return plain prose. A naive `JSON.parse()` would cause random production crashes.

Three layers of defence (`cloudflare/worker.mjs`):

```js
function extractJson(text) {
  // Layer 1 — strip markdown code fences
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  // Layer 2 — regex out the first JSON object from surrounding noise
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  // Layer 3 — never throw; return null and let the caller degrade gracefully
  try {
    return JSON.parse(objMatch[0]);
  } catch {
    return null;
  }
}
```

```js
// Caller side: a parse failure is not a flow failure — degrade to manual entry
const parsed = extractJson(modelOutput);
if (!parsed) return json(200, { ok: false, fallback: 'manual' });
```

Supporting design decisions:

- **Constraining the model**: the category enum is hard-coded into the system prompt and the current date is injected, shrinking the space for improvisation; parsing requests use `temperature: 0.2` for determinism.
- **Separating draft state from committed state**: `ParsedBill` (AI draft, carries a `confidence` score) and `Bill` (confirmed record with `id` / `created_at`) are distinct types. **AI output is always a draft; only user confirmation turns it into data** — so a model mistake can never corrupt the ledger.
- **Correction in the UI**: parsed fields pre-fill the form for the user to adjust, instead of forcing a retry.

> This chain — constrain → validate → degrade → human fallback — is what it takes to put an LLM into a real business flow.

## Other Technical Notes

| Topic | Implementation |
| --- | --- |
| **Streaming responses** | `fetch` + `ReadableStream` reads SSE, splits events on `\n\n`, and renders progressively for a typewriter effect |
| **Offline capability** | Service Worker caches the app shell, IndexedDB stores data — bookkeeping works with no network |
| **Zero-cost deployment** | `vite build` emits `worker.mjs` as `dist/_worker.js`; frontend and API deploy together on Cloudflare Pages |
| **Secret management** | API keys are injected into the Worker via `wrangler secret` and **never committed** (`.env` is gitignored) |
| **Cross-platform reuse** | Data, API, and type layers are decoupled from the UI, so the same logic runs in both the browser PWA and an Electron desktop build |

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, TypeScript 5, Vite 5, React Router 7, TDesign, Tailwind CSS |
| Storage | IndexedDB (bills), localStorage (preferences) |
| AI | Volcengine Ark / Doubao (any OpenAI-compatible endpoint), prompt engineering, structured-output validation |
| OCR / Speech | Tesseract.js (on-device), Web Speech API |
| Backend | Cloudflare Workers (stateless API proxy), SSE |
| Tooling | Git, TypeScript type checking, npm build pipeline |

## Getting Started

```bash
npm install
npm run dev          # frontend :5173 + local backend :3000
```

To enable AI features, provide a model key:

```bash
# .env
ARK_API_KEY=your_volcengine_ark_key
# or any OpenAI-compatible provider
DEEPSEEK_API_KEY=sk-xxx
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

> The app remains fully usable without a key: manual entry, analytics and voice-to-text (a browser-native capability) all work — only AI parsing and AI chat require one.

## Deployment

```bash
npm run build        # build frontend, emit worker.mjs as dist/_worker.js
npx wrangler pages deploy dist
```

Configure the Worker's environment variables in the Cloudflare dashboard (`ARK_API_KEY` should be set as a secret).

## Project Structure

```
src/
├── App.tsx                 Route entry
├── config.ts               Runtime configuration
└── ledger/
    ├── types.ts            Data models: Bill / ParsedBill / Summary / Stats
    ├── db.ts               IndexedDB layer (CRUD, sorting, pending-sync queue)
    ├── api.ts              API wrapper (fetch + SSE stream parsing)
    ├── stats.ts            Aggregations and AI context construction
    ├── useOCR.ts           On-device OCR hook
    ├── auth.ts             Auth state
    ├── pages/              5 pages: Home / Add / Stats / AI Chat / Profile
    └── components/         TabBar, BillItem, InstallPrompt
cloudflare/
├── worker.mjs              AI proxy: prompt building, output recovery, SSE relay
└── wrangler.toml           Cloudflare deployment config
public/
├── sw.js                   Service Worker (offline cache)
└── manifest.json           PWA manifest
```

## Roadmap

- [ ] Unit tests for the LLM output parsing layer, covering malformed response formats
- [ ] GitHub Actions CI: type check + build + test automation
- [ ] Multi-device sync and conflict resolution via Cloudflare D1
- [ ] A labelled evaluation set to quantify parsing accuracy

## About

A personal independent project. I owned the requirements, architecture decisions, acceptance criteria and deployment; AI coding tools were used extensively for implementation, with every layer reviewed, debugged and modified by me.

---

**Author**: [wusuowei-0](https://github.com/wusuowei-0) · Computer Science, Hebei Finance University
