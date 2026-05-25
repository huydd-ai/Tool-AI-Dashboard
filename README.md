# PrivRouter — Private AI API Gateway

> A self-hosted, private alternative to 9router — local AI proxy server with a beautiful dashboard.

![Dashboard](https://img.shields.io/badge/dashboard-localhost%3A3717-6366f1?style=flat-square)
![Node](https://img.shields.io/badge/node-%3E%3D18-green?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

---

## Features

- 🔀 **Smart Routing** — Priority-based or round-robin across multiple accounts
- 🔁 **Auto-Fallback** — Automatically retry with next account on rate limits (429) or errors
- 🔑 **Encrypted Keys** — All API keys stored locally with AES-256-CBC encryption
- 📊 **Usage Dashboard** — Real-time token counts, request stats, cost estimates
- 💰 **Cost Tracking** — Per-request USD cost for 50+ models
- 📋 **Request Logs** — Full history with model, provider, tokens, latency, status
- 🌐 **6 Providers** — OpenAI, Anthropic, Gemini, Groq, OpenRouter, Ollama

## Supported Providers

| Provider | Models |
|---|---|
| **OpenAI** | GPT-4o, GPT-4.1, o1, o3, o4-mini |
| **Anthropic** | Claude Opus/Sonnet/Haiku (all versions) |
| **Google Gemini** | Gemini 2.5 Pro/Flash, 2.0 Flash |
| **Groq** | Llama 3.3, Mixtral, Gemma |
| **OpenRouter** | All models via openrouter.ai |
| **Ollama** | Any local model |

## Quick Start

### Requirements
- Node.js >= 18

### Install & Run

```bash
git clone https://github.com/huydd-ai/Tool-AI-Dashboard.git
cd Tool-AI-Dashboard
npm install
node server.js
```

Open **http://localhost:3717** in your browser.

### Configure AI Tools

Point any AI tool to:
```
Base URL: http://localhost:3717/v1
API Key:  any-string (e.g. sk-privrouter)
```

| Tool | Where to set |
|---|---|
| **Cursor** | Settings → AI → Override OpenAI Base URL |
| **Cline** | Settings → API Provider → Base URL |
| **Continue** | `config.json` → `apiBase` |
| **Claude Code** | `ANTHROPIC_BASE_URL` env var |

## Dashboard Pages

| Page | Description |
|---|---|
| **Overview** | Stats cards, 7-day charts, top models, recent requests |
| **API Accounts** | Manage provider keys (AES-256 encrypted at rest) |
| **Models** | Create aliases e.g. `smart` → `claude-3-5-sonnet-20241022` |
| **Routing** | Priority vs Round-Robin, fallback on error codes |
| **Logs** | Full request history, CSV export |

## Auto-start on Boot

```bash
npm install -g pm2
pm2 start server.js --name privrouter
pm2 startup && pm2 save
```

## Privacy

- All data stored **locally** in `privrouter.db` (SQLite)
- API keys encrypted with **AES-256-CBC** — encryption key in `.env` (never committed)
- No telemetry, no cloud sync

## License

MIT
