/**
 * db.js — SQLite database layer for PrivRouter
 * Uses sql.js (pure JS/WASM — no native compilation needed)
 * All data stored locally in privrouter.db
 * API keys encrypted with AES-256-CBC
 */
'use strict';
const initSqlJs  = require('sql.js');
const crypto     = require('crypto');
const fs         = require('fs');
const path       = require('path');

// ── Encryption key management ──────────────────────────────────────────────
const ENV_PATH = path.join(__dirname, '.env');
let ENCRYPTION_KEY;

if (fs.existsSync(ENV_PATH)) {
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  const match   = content.match(/ENCRYPTION_KEY=([a-f0-9]{64})/);
  if (match) ENCRYPTION_KEY = match[1];
}
if (!ENCRYPTION_KEY) {
  ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  fs.appendFileSync(ENV_PATH, `\nENCRYPTION_KEY=${ENCRYPTION_KEY}\n`);
  console.log('[PrivRouter] Generated new encryption key → .env');
}
const KEY_BUF = Buffer.from(ENCRYPTION_KEY, 'hex');

function encrypt(text) {
  const iv      = crypto.randomBytes(16);
  const cipher  = crypto.createCipheriv('aes-256-cbc', KEY_BUF, iv);
  let enc       = cipher.update(text, 'utf8', 'hex');
  enc          += cipher.final('hex');
  return iv.toString('hex') + ':' + enc;
}
function decrypt(text) {
  if (!text || !text.includes(':')) return text;
  const [ivHex, enc] = text.split(':');
  const iv           = Buffer.from(ivHex, 'hex');
  const decipher     = crypto.createDecipheriv('aes-256-cbc', KEY_BUF, iv);
  let dec            = decipher.update(enc, 'hex', 'utf8');
  dec               += decipher.final('utf8');
  return dec;
}
function maskKey(key) {
  if (!key || key.length < 8) return '****';
  return key.slice(0, 6) + '••••••••' + key.slice(-4);
}

// ── Database file path ─────────────────────────────────────────────────────
const DB_PATH = path.join(__dirname, 'privrouter.db');

// ── sql.js wrapper that mimics better-sqlite3 API ─────────────────────────
let _db = null;
let _sqlJs = null;

/** Initialise the database (async, called once at startup) */
async function initDb() {
  _sqlJs = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    _db = new _sqlJs.Database(buf);
  } else {
    _db = new _sqlJs.Database();
  }

  // WAL mode not available in sql.js, but it's single-process so fine
  exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      provider   TEXT NOT NULL,
      api_key    TEXT NOT NULL,
      base_url   TEXT DEFAULT '',
      is_active  INTEGER DEFAULT 1,
      priority   INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS models (
      id         TEXT PRIMARY KEY,
      alias      TEXT UNIQUE NOT NULL,
      provider   TEXT NOT NULL,
      model_id   TEXT NOT NULL,
      account_id TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS routing_config (
      id     INTEGER PRIMARY KEY,
      config TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS request_logs (
      id                TEXT PRIMARY KEY,
      timestamp         INTEGER DEFAULT 0,
      account_id        TEXT DEFAULT '',
      account_name      TEXT DEFAULT '',
      provider          TEXT DEFAULT '',
      model             TEXT DEFAULT '',
      prompt_tokens     INTEGER DEFAULT 0,
      completion_tokens INTEGER DEFAULT 0,
      total_tokens      INTEGER DEFAULT 0,
      cost_usd          REAL DEFAULT 0,
      latency_ms        INTEGER DEFAULT 0,
      status            TEXT DEFAULT 'success',
      error_message     TEXT DEFAULT '',
      request_path      TEXT DEFAULT '/v1/chat/completions'
    );
  `);

  // Default routing config
  if (!queryOne('SELECT id FROM routing_config WHERE id=1')) {
    run('INSERT INTO routing_config (id,config) VALUES (?,?)', [1,
      JSON.stringify({ strategy: 'priority', fallbackEnabled: true, retryOn: [429,500,502,503] })
    ]);
  }
  persist();
  console.log('[PrivRouter] Database ready →', DB_PATH);
}

// ── Low-level sql.js helpers ───────────────────────────────────────────────
function nowSec() { return Math.floor(Date.now() / 1000); }
const uuid = () => crypto.randomUUID();

function exec(sql) {
  _db.run(sql);
}

function run(sql, params = []) {
  _db.run(sql, params);
}

function queryAll(sql, params = []) {
  const stmt = _db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    const names = stmt.getColumnNames();
    const vals  = stmt.get();
    const row   = {};
    names.forEach((n, i) => row[n] = vals[i]);
    rows.push(row);
  }
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows[0] || null;
}

/** Persist DB to disk after writes */
let _persistTimeout = null;
function persist() {
  if (_persistTimeout) clearTimeout(_persistTimeout);
  _persistTimeout = setTimeout(() => {
    const data = _db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  }, 500); // debounce 500ms
}

// ── Accounts ───────────────────────────────────────────────────────────────
function getAccounts() {
  return queryAll('SELECT id,name,provider,base_url,is_active,priority,created_at FROM accounts ORDER BY priority DESC, name');
}
function getAccountById(id) {
  const a = queryOne('SELECT * FROM accounts WHERE id=?', [id]);
  if (!a) return null;
  return { ...a, api_key: decrypt(a.api_key) };
}
function getActiveAccounts() {
  return queryAll('SELECT * FROM accounts WHERE is_active=1 ORDER BY priority DESC, name')
    .map(a => ({ ...a, api_key: decrypt(a.api_key) }));
}
function createAccount({ name, provider, api_key, base_url = '', priority = 0 }) {
  const id = uuid();
  run('INSERT INTO accounts (id,name,provider,api_key,base_url,priority,created_at) VALUES (?,?,?,?,?,?,?)',
    [id, name, provider, encrypt(api_key), base_url, priority, nowSec()]);
  persist();
  return id;
}
function updateAccount(id, data) {
  const existing = queryOne('SELECT * FROM accounts WHERE id=?', [id]);
  if (!existing) return;
  const name      = data.name      !== undefined ? data.name      : existing.name;
  const base_url  = data.base_url  !== undefined ? data.base_url  : existing.base_url;
  const is_active = data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active;
  const priority  = data.priority  !== undefined ? data.priority  : existing.priority;
  const api_key   = data.api_key   !== undefined && data.api_key !== ''
    ? encrypt(data.api_key)
    : existing.api_key;
  run('UPDATE accounts SET name=?,api_key=?,base_url=?,is_active=?,priority=? WHERE id=?',
    [name, api_key, base_url, is_active, priority, id]);
  persist();
}
function deleteAccount(id) {
  run('DELETE FROM accounts WHERE id=?', [id]);
  persist();
}

// ── Models ─────────────────────────────────────────────────────────────────
function getModels() { return queryAll('SELECT * FROM models ORDER BY alias'); }
function createModel(d) {
  const id = uuid();
  run('INSERT OR REPLACE INTO models (id,alias,provider,model_id,account_id) VALUES (?,?,?,?,?)',
    [id, d.alias, d.provider, d.model_id, d.account_id || '']);
  persist();
  return id;
}
function deleteModel(id) { run('DELETE FROM models WHERE id=?', [id]); persist(); }

// ── Routing config ─────────────────────────────────────────────────────────
function getRoutingConfig() {
  const r = queryOne('SELECT config FROM routing_config WHERE id=1');
  return r ? JSON.parse(r.config) : {};
}
function updateRoutingConfig(c) {
  run('UPDATE routing_config SET config=? WHERE id=1', [JSON.stringify(c)]);
  persist();
}

// ── Logs ───────────────────────────────────────────────────────────────────
function createLog(d) {
  const id = uuid();
  run(`INSERT INTO request_logs
    (id,timestamp,account_id,account_name,provider,model,prompt_tokens,completion_tokens,total_tokens,cost_usd,latency_ms,status,error_message,request_path)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, nowSec(), d.account_id||'', d.account_name||'', d.provider||'', d.model||'',
     d.prompt_tokens||0, d.completion_tokens||0, d.total_tokens||0,
     d.cost_usd||0, d.latency_ms||0, d.status||'success', d.error_message||'', d.request_path||'/v1/chat/completions']);
  persist();
  return id;
}
function getLogs(limit = 50, offset = 0) {
  return queryAll('SELECT * FROM request_logs ORDER BY timestamp DESC LIMIT ? OFFSET ?', [limit, offset]);
}
function getLogCount() {
  return (queryOne('SELECT COUNT(*) as n FROM request_logs') || {}).n || 0;
}
function clearLogs() { run('DELETE FROM request_logs'); persist(); }

// ── Stats ──────────────────────────────────────────────────────────────────
function getStats() {
  const day1ago = nowSec() - 86400;
  const day7ago = nowSec() - 604800;

  const total    = queryOne('SELECT COUNT(*) as requests, COALESCE(SUM(total_tokens),0) as tokens, COALESCE(SUM(cost_usd),0) as cost FROM request_logs');
  const today    = queryOne('SELECT COUNT(*) as requests, COALESCE(SUM(total_tokens),0) as tokens, COALESCE(SUM(cost_usd),0) as cost FROM request_logs WHERE timestamp > ?', [day1ago]);
  const byModel  = queryAll('SELECT model,provider,COUNT(*) as requests,COALESCE(SUM(total_tokens),0) as tokens,COALESCE(SUM(cost_usd),0) as cost FROM request_logs GROUP BY model ORDER BY requests DESC LIMIT 10');
  const byProvider = queryAll('SELECT provider,COUNT(*) as requests,COALESCE(SUM(total_tokens),0) as tokens,COALESCE(SUM(cost_usd),0) as cost FROM request_logs GROUP BY provider ORDER BY requests DESC');
  const byAccount  = queryAll('SELECT account_name,provider,COUNT(*) as requests,COALESCE(SUM(total_tokens),0) as tokens,COALESCE(SUM(cost_usd),0) as cost FROM request_logs GROUP BY account_id ORDER BY requests DESC LIMIT 10');

  // Daily - last 7 days using JS date formatting
  const rawDaily = queryAll('SELECT timestamp, total_tokens, cost_usd FROM request_logs WHERE timestamp > ? ORDER BY timestamp', [day7ago]);
  const dayMap = {};
  rawDaily.forEach(r => {
    const d = new Date(r.timestamp * 1000);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    if (!dayMap[key]) dayMap[key] = { date: key, requests: 0, tokens: 0, cost: 0 };
    dayMap[key].requests++;
    dayMap[key].tokens += (r.total_tokens || 0);
    dayMap[key].cost   += (r.cost_usd || 0);
  });
  const daily = Object.values(dayMap).sort((a,b) => a.date.localeCompare(b.date));

  const srRow = queryOne('SELECT ROUND(100.0 * SUM(CASE WHEN status=\'success\' THEN 1 ELSE 0 END) / MAX(COUNT(*),1), 1) as rate FROM request_logs WHERE timestamp > ?', [day1ago]);

  return { total, today, byModel, byProvider, byAccount, daily, successRate: srRow?.rate ?? 100 };
}

module.exports = {
  initDb, encrypt, decrypt, maskKey,
  getAccounts, getAccountById, getActiveAccounts, createAccount, updateAccount, deleteAccount,
  getModels, createModel, deleteModel,
  getRoutingConfig, updateRoutingConfig,
  createLog, getLogs, getLogCount, clearLogs,
  getStats,
};
