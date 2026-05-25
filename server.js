/**
 * server.js — PrivRouter main server
 * Proxy:     http://localhost:3717/v1  (OpenAI-compatible)
 * Dashboard: http://localhost:3717
 */
'use strict';

const express  = require('express');
const path     = require('path');
const dbModule = require('./db');
const providers= require('./providers');
const { calculateCost } = require('./pricing');

const app  = express();
const PORT = parseInt(process.env.PORT || '3717', 10);

// Round-robin state per provider
const rrIndex = {};

// ─────────────────────────────────────────────────────────────────────────
// Middleware
// ─────────────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// CORS for local AI tools
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin',  '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-api-key,anthropic-version');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ─────────────────────────────────────────────────────────────────────────
// Account selection / routing
// ─────────────────────────────────────────────────────────────────────────
function selectAccounts(model, config) {
  let accounts = dbModule.getActiveAccounts();
  if (!accounts.length) return [];

  // Filter by model prefix if custom model aliases exist
  const modelMap = dbModule.getModels();
  let targetProvider = null;
  const alias = modelMap.find(m => m.alias === model || m.model_id === model);
  if (alias) targetProvider = alias.provider;

  if (targetProvider) {
    accounts = accounts.filter(a => a.provider === targetProvider);
  }

  // Apply strategy
  const strategy = config.strategy || 'priority';
  if (strategy === 'round-robin') {
    // Group by provider and rotate
    const key = targetProvider || 'all';
    if (rrIndex[key] === undefined) rrIndex[key] = 0;
    const idx = rrIndex[key] % accounts.length;
    rrIndex[key]++;
    return [accounts[idx], ...accounts.filter((_, i) => i !== idx)];
  }

  // Default: priority order (already sorted by DB)
  return accounts;
}

function isRetryable(status, config) {
  const retryOn = config.retryOn || [429, 500, 502, 503];
  return retryOn.includes(status);
}

// ─────────────────────────────────────────────────────────────────────────
// ████  MANAGEMENT API  ████
// ─────────────────────────────────────────────────────────────────────────

// ── Status ──────────────────────────────────────────────────────────────
app.get('/api/status', (req, res) => {
  res.json({ status: 'running', port: PORT, version: '1.0.0', uptime: process.uptime() });
});

// ── Accounts ─────────────────────────────────────────────────────────────
app.get('/api/accounts', (req, res) => {
  const accounts = dbModule.getAccounts().map(a => ({
    ...a,
    api_key_masked: dbModule.maskKey(
      (() => { try { const full = dbModule.getAccountById(a.id); return full?.api_key || ''; } catch(_){return '';} })()
    ),
  }));
  res.json(accounts);
});

app.post('/api/accounts', (req, res) => {
  const { name, provider, api_key, base_url, priority } = req.body;
  if (!name || !provider || !api_key)
    return res.status(400).json({ error: 'name, provider, api_key are required' });
  const id = dbModule.createAccount({ name, provider, api_key, base_url: base_url || '', priority: priority || 0 });
  res.json({ id, ok: true });
});

app.put('/api/accounts/:id', (req, res) => {
  dbModule.updateAccount(req.params.id, req.body);
  res.json({ ok: true });
});

app.delete('/api/accounts/:id', (req, res) => {
  dbModule.deleteAccount(req.params.id);
  res.json({ ok: true });
});

// ── Models ────────────────────────────────────────────────────────────────
app.get('/api/models', (req, res) => {
  res.json(dbModule.getModels());
});

app.post('/api/models', (req, res) => {
  const { alias, provider, model_id, account_id } = req.body;
  if (!alias || !provider || !model_id)
    return res.status(400).json({ error: 'alias, provider, model_id required' });
  const id = dbModule.createModel({ alias, provider, model_id, account_id });
  res.json({ id, ok: true });
});

app.delete('/api/models/:id', (req, res) => {
  dbModule.deleteModel(req.params.id);
  res.json({ ok: true });
});

// ── Routing config ────────────────────────────────────────────────────────
app.get('/api/routing', (req, res) => {
  res.json(dbModule.getRoutingConfig());
});

app.put('/api/routing', (req, res) => {
  dbModule.updateRoutingConfig(req.body);
  res.json({ ok: true });
});

// ── Stats & Logs ──────────────────────────────────────────────────────────
app.get('/api/stats', (req, res) => {
  res.json(dbModule.getStats());
});

app.get('/api/logs', (req, res) => {
  const limit  = Math.min(parseInt(req.query.limit  || '50'),  200);
  const offset = parseInt(req.query.offset || '0');
  res.json({ logs: dbModule.getLogs(limit, offset), total: dbModule.getLogCount() });
});

app.delete('/api/logs', (req, res) => {
  dbModule.clearLogs();
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────
// ████  PROXY — /v1/*  ████
// ─────────────────────────────────────────────────────────────────────────

// List available models
app.get('/v1/models', (req, res) => {
  const accounts  = dbModule.getActiveAccounts();
  const providers_= [...new Set(accounts.map(a => a.provider))];
  const builtIn   = dbModule.getModels().map(m => ({
    id: m.alias, object: 'model', created: 0, owned_by: m.provider,
  }));
  const dynamic = providers_.flatMap(p => PROVIDER_MODELS[p] || []).map(id => ({
    id, object: 'model', created: 0, owned_by: id.split('/')[0] || 'unknown',
  }));
  res.json({ object: 'list', data: [...builtIn, ...dynamic] });
});

// Main proxy handler
app.post('/v1/*', async (req, res) => {
  const reqPath  = req.path;         // e.g. /v1/chat/completions
  const body     = req.body;
  const model    = body.model || 'gpt-4o';
  const isStream = !!body.stream;
  const config   = dbModule.getRoutingConfig();
  const accounts = selectAccounts(model, config);
  const startMs  = Date.now();

  if (!accounts.length) {
    return res.status(503).json({
      error: { message: 'No active accounts configured. Add an API account in the dashboard.', type: 'no_accounts' },
    });
  }

  let lastStatus  = 0;
  let lastMessage = 'Unknown error';

  for (const account of accounts) {
    try {
      const { url, headers, body: reqBody } = providers.buildRequest(account, body, reqPath);

      const response = await fetch(url, {
        method:  'POST',
        headers,
        body:    JSON.stringify(reqBody),
        signal:  AbortSignal.timeout(120_000),
      });

      lastStatus = response.status;

      // Non-2xx — check if retryable
      if (!response.ok) {
        let errMsg = `HTTP ${response.status}`;
        try { const j = await response.json(); errMsg = j.error?.message || j.message || errMsg; } catch(_) {}
        lastMessage = errMsg;

        if (config.fallbackEnabled && isRetryable(response.status, config) && accounts.length > 1) {
          console.warn(`[PrivRouter] ${account.name} → ${response.status}, trying next account…`);
          continue;
        }

        // Log failure
        dbModule.createLog({
          account_id: account.id, account_name: account.name, provider: account.provider,
          model, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost_usd: 0,
          latency_ms: Date.now() - startMs, status: 'error', error_message: errMsg, request_path: reqPath,
        });
        return res.status(response.status).json({ error: { message: errMsg, type: 'provider_error' } });
      }

      // ── Streaming ────────────────────────────────────────────────────
      if (isStream) {
        await providers.streamResponse(account, response, res, model, (pt, ct) => {
          const totalTokens = pt + ct;
          dbModule.createLog({
            account_id: account.id, account_name: account.name, provider: account.provider,
            model, prompt_tokens: pt, completion_tokens: ct, total_tokens: totalTokens,
            cost_usd: calculateCost(model, account.provider, pt, ct),
            latency_ms: Date.now() - startMs, status: 'success', request_path: reqPath,
          });
        });
        return res.end();
      }

      // ── Non-streaming ────────────────────────────────────────────────
      const result = await providers.parseResponse(account, response, model);
      const usage  = result.usage || {};
      const pt     = usage.prompt_tokens     || 0;
      const ct     = usage.completion_tokens || 0;

      dbModule.createLog({
        account_id: account.id, account_name: account.name, provider: account.provider,
        model, prompt_tokens: pt, completion_tokens: ct, total_tokens: pt + ct,
        cost_usd: calculateCost(model, account.provider, pt, ct),
        latency_ms: Date.now() - startMs, status: 'success', request_path: reqPath,
      });

      return res.json(result);

    } catch (err) {
      lastMessage = err.message;
      if (config.fallbackEnabled && accounts.length > 1) {
        console.warn(`[PrivRouter] ${account.name} → Error: ${err.message}, trying next…`);
        continue;
      }
      break;
    }
  }

  // All accounts failed
  dbModule.createLog({
    provider: 'unknown', model, latency_ms: Date.now() - startMs,
    status: 'error', error_message: lastMessage, request_path: reqPath,
  });
  res.status(502).json({ error: { message: lastMessage, type: 'all_accounts_failed' } });
});

// ─────────────────────────────────────────────────────────────────────────
// Helpful model list per provider (for /v1/models endpoint)
// ─────────────────────────────────────────────────────────────────────────
const PROVIDER_MODELS = {
  openai:     ['gpt-4o','gpt-4o-mini','gpt-4.1','gpt-4.1-mini','gpt-4.1-nano','o1','o1-mini','o3','o3-mini','o4-mini'],
  anthropic:  ['claude-opus-4-5','claude-sonnet-4-5','claude-3-7-sonnet-20250219','claude-3-5-sonnet-20241022','claude-3-5-haiku-20241022','claude-3-opus-20240229'],
  gemini:     ['gemini-2.5-pro','gemini-2.5-flash','gemini-2.0-flash','gemini-2.0-flash-lite','gemini-1.5-pro','gemini-1.5-flash'],
  groq:       ['llama-3.3-70b-versatile','llama-3.1-8b-instant','mixtral-8x7b-32768','gemma2-9b-it','deepseek-r1-distill-llama-70b'],
  openrouter: ['openai/gpt-4o','anthropic/claude-3-5-sonnet','google/gemini-2.0-flash','deepseek/deepseek-r1','meta-llama/llama-3.3-70b-instruct'],
  ollama:     ['llama3.2','llama3.1','qwen2.5','mistral','phi4','deepseek-r1'],
};

// SPA fallback
app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/v1')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─────────────────────────────────────────────────────────────────────────
// Start
// ─────────────────────────────────────────────────────────────────────────
// Init DB (async sql.js) then start listening
dbModule.initDb().then(() => {
app.listen(PORT, '127.0.0.1', () => {
  console.log('\n');
  console.log('  ██████╗ ██████╗ ██╗██╗   ██╗██████╗  ██████╗ ██╗   ██╗████████╗███████╗██████╗ ');
  console.log('  ██╔══██╗██╔══██╗██║██║   ██║██╔══██╗██╔═══██╗██║   ██║╚══██╔══╝██╔════╝██╔══██╗');
  console.log('  ██████╔╝██████╔╝██║██║   ██║██████╔╝██║   ██║██║   ██║   ██║   █████╗  ██████╔╝');
  console.log('  ██╔═══╝ ██╔══██╗██║╚██╗ ██╔╝██╔══██╗██║   ██║██║   ██║   ██║   ██╔══╝  ██╔══██╗');
  console.log('  ██║     ██║  ██║██║ ╚████╔╝ ██║  ██║╚██████╔╝╚██████╔╝   ██║   ███████╗██║  ██║');
  console.log('  ╚═╝     ╚═╝  ╚═╝╚═╝  ╚═══╝  ╚═╝  ╚═╝ ╚═════╝  ╚═════╝    ╚═╝   ╚══════╝╚═╝  ╚═╝');
  console.log('\n  🚀 Running at  → http://localhost:' + PORT);
  console.log('  🎛️  Dashboard   → http://localhost:' + PORT);
  console.log('  🔌  API Proxy  → http://localhost:' + PORT + '/v1');
  console.log('  🗄️  Database   → ' + path.join(__dirname, 'privrouter.db'));
  console.log('\n  Configure AI tools to use: http://localhost:' + PORT + '/v1');
  console.log('  ──────────────────────────────────────────────────\n');
});
}).catch(err => { console.error('[PrivRouter] DB init failed:', err); process.exit(1); });
