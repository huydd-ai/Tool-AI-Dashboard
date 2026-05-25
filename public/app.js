/* ─────────────────────────────────────────────────────────────────────────
   app.js — PrivRouter Dashboard Frontend
   Pure vanilla JS SPA — no framework needed
   ───────────────────────────────────────────────────────────────────────── */
'use strict';

// ── State ─────────────────────────────────────────────────────────────────
const state = {
  page: 'overview',
  accounts: [],
  models: [],
  logs: [],
  logTotal: 0,
  logPage: 0,
  logLimit: 50,
  logFilterProvider: '',
  logFilterStatus: '',
  stats: null,
  routing: null,
  editAccountId: null,
  charts: { daily: null, provider: null },
};

// ── API helpers ────────────────────────────────────────────────────────────
const api = {
  async get(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
  async post(path, body) {
    const r = await fetch(path, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
    if (!r.ok) { const e = await r.json().catch(()=>{}); throw new Error(e?.error || `HTTP ${r.status}`); }
    return r.json();
  },
  async put(path, body) {
    const r = await fetch(path, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
  async del(path) {
    const r = await fetch(path, { method:'DELETE' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
};

// ── Toast ─────────────────────────────────────────────────────────────────
function toast(msg, type = 'info', duration = 3000) {
  const c = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.innerHTML = `<div class="toast-dot"></div><span>${msg}</span>`;
  c.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateX(20px)'; t.style.transition = '0.3s'; setTimeout(() => t.remove(), 300); }, duration);
}

// ── Number formatters ─────────────────────────────────────────────────────
function fmtNum(n) {
  if (n === null || n === undefined) return '—';
  n = +n;
  if (n >= 1_000_000) return (n/1_000_000).toFixed(1) + 'M';
  if (n >= 1_000)     return (n/1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}
function fmtCost(n) {
  if (!n) return '$0.00';
  n = +n;
  if (n < 0.001) return '<$0.001';
  if (n < 1)     return '$' + n.toFixed(4);
  return '$' + n.toFixed(2);
}
function fmtMs(ms) {
  if (!ms) return '—';
  if (ms < 1000) return ms + 'ms';
  return (ms/1000).toFixed(1) + 's';
}
function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  const now = new Date();
  const diff = (now - d) / 1000;
  if (diff < 60)   return Math.round(diff) + 's ago';
  if (diff < 3600) return Math.round(diff/60) + 'm ago';
  if (diff < 86400)return Math.round(diff/3600) + 'h ago';
  return d.toLocaleDateString();
}
function fmtTokens(n) { return fmtNum(n || 0); }

// ── Provider colors ───────────────────────────────────────────────────────
const PROVIDER_COLORS = {
  openai:     '#10a37f',
  anthropic:  '#cd7f32',
  gemini:     '#4285f4',
  groq:       '#f97316',
  openrouter: '#a855f7',
  ollama:     '#14b8a6',
};
const PROVIDER_EMOJI = {
  openai: '🟢', anthropic: '🟠', gemini: '🔵', groq: '🟡', openrouter: '🟣', ollama: '🔵'
};

// ═════════════════════════════════════════════════════════════════════════
// ROUTING / NAVIGATION
// ═════════════════════════════════════════════════════════════════════════
function navigate(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const pageEl = document.getElementById(`page-${page}`);
  const navEl  = document.getElementById(`nav-${page}`);
  if (pageEl) pageEl.classList.add('active');
  if (navEl)  navEl.classList.add('active');

  state.page = page;
  loadPage(page);
}

function loadPage(page) {
  switch (page) {
    case 'overview': loadOverview(); break;
    case 'accounts': loadAccounts(); break;
    case 'models':   loadModels();   break;
    case 'routing':  loadRouting();  break;
    case 'logs':     loadLogs();     break;
  }
}

// ── Nav click delegation ──────────────────────────────────────────────────
document.querySelectorAll('.nav-item, .card-link').forEach(el => {
  el.addEventListener('click', e => {
    e.preventDefault();
    navigate(el.dataset.page);
  });
});
document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    btn.closest('.providers-filter').querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    renderAccounts(btn.dataset.filter);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// STATUS CHECK
// ═════════════════════════════════════════════════════════════════════════
async function checkStatus() {
  try {
    const s = await api.get('/api/status');
    const dot = document.getElementById('statusDot');
    dot.classList.add('online');
    dot.title = `Online — uptime ${Math.round(s.uptime)}s`;
  } catch {
    document.getElementById('statusDot').classList.remove('online');
  }
}

// ═════════════════════════════════════════════════════════════════════════
// OVERVIEW PAGE
// ═════════════════════════════════════════════════════════════════════════
async function loadOverview() {
  try {
    const [stats, logsData, accounts] = await Promise.all([
      api.get('/api/stats'),
      api.get('/api/logs?limit=8'),
      api.get('/api/accounts'),
    ]);
    state.stats    = stats;
    state.accounts = accounts;

    renderStatCards(stats, accounts);
    renderDailyChart(stats.daily || []);
    renderProviderChart(stats.byProvider || []);
    renderRecentLogs(logsData.logs || []);
    renderTopModels(stats.byModel || []);
    updateAccountsBadge(accounts.length);
  } catch (e) {
    toast('Failed to load overview: ' + e.message, 'error');
  }
}

function renderStatCards(stats, accounts) {
  const total = stats.total || {};
  const today = stats.today || {};
  const active = accounts.filter(a => a.is_active).length;

  document.getElementById('statTotalReqs').textContent    = fmtNum(total.requests);
  document.getElementById('statTodayReqs').textContent    = fmtNum(today.requests) + ' today';
  document.getElementById('statTotalTokens').textContent  = fmtNum(total.tokens);
  document.getElementById('statTodayTokens').textContent  = fmtNum(today.tokens) + ' today';
  document.getElementById('statTotalCost').textContent    = fmtCost(total.cost);
  document.getElementById('statTodayCost').textContent    = fmtCost(today.cost) + ' today';
  document.getElementById('statActiveAccounts').textContent = active;
  document.getElementById('statSuccessRate').textContent  = (stats.successRate ?? 100) + '% success';
}

function renderDailyChart(daily) {
  const ctx = document.getElementById('dailyChart').getContext('2d');
  if (state.charts.daily) state.charts.daily.destroy();

  const labels = daily.map(d => d.date.slice(5)); // MM-DD
  const reqs   = daily.map(d => d.requests);
  const tokens = daily.map(d => d.tokens);

  state.charts.daily = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Requests',
          data: reqs,
          backgroundColor: 'rgba(99,102,241,0.7)',
          borderColor: '#6366f1',
          borderWidth: 1,
          borderRadius: 4,
          yAxisID: 'y',
        },
        {
          label: 'Tokens',
          data: tokens,
          type: 'line',
          borderColor: '#8b5cf6',
          backgroundColor: 'rgba(139,92,246,0.1)',
          borderWidth: 2,
          pointRadius: 3,
          tension: 0.3,
          fill: true,
          yAxisID: 'y1',
        },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { intersect: false, mode: 'index' },
      plugins: { legend: { labels: { color: '#8b8ba8', font: { size: 11 } } } },
      scales: {
        x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#4a4a68', font: { size: 11 } } },
        y: {
          position: 'left',
          grid: { color: 'rgba(255,255,255,0.05)' },
          ticks: { color: '#4a4a68', font: { size: 11 } },
        },
        y1: {
          position: 'right',
          grid: { drawOnChartArea: false },
          ticks: { color: '#4a4a68', font: { size: 11 }, callback: v => fmtNum(v) },
        },
      },
    },
  });
}

function renderProviderChart(byProvider) {
  const ctx = document.getElementById('providerChart').getContext('2d');
  if (state.charts.provider) state.charts.provider.destroy();
  if (!byProvider.length) return;

  state.charts.provider = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: byProvider.map(p => p.provider),
      datasets: [{
        data: byProvider.map(p => p.requests),
        backgroundColor: byProvider.map(p => PROVIDER_COLORS[p.provider] || '#6366f1'),
        borderColor: '#07070f',
        borderWidth: 3,
        hoverOffset: 6,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#8b8ba8', font: { size: 11 }, padding: 12, boxWidth: 12 } },
        tooltip: { callbacks: { label: c => ` ${c.label}: ${c.raw} reqs` } },
      },
      cutout: '65%',
    },
  });
}

function renderRecentLogs(logs) {
  const tbody = document.getElementById('recentLogsBody');
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty">No requests yet — add an account and start proxying</td></tr>';
    return;
  }
  tbody.innerHTML = logs.map(l => `
    <tr>
      <td class="mono truncate" style="max-width:140px">${l.model || '—'}</td>
      <td><span class="provider-badge badge-${l.provider}">${l.provider || '—'}</span></td>
      <td>${fmtTokens(l.total_tokens)}</td>
      <td>${fmtCost(l.cost_usd)}</td>
      <td><span class="badge-status badge-${l.status}">${l.status}</span></td>
      <td style="color:var(--text-muted)">${fmtTime(l.timestamp)}</td>
    </tr>
  `).join('');
}

function renderTopModels(byModel) {
  const el = document.getElementById('topModelsList');
  if (!byModel.length) { el.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:0.85rem">No data yet</div>'; return; }
  const maxReqs = Math.max(...byModel.map(m => m.requests), 1);
  el.innerHTML = `<div class="top-bar-wrap">${byModel.slice(0,6).map(m => `
    <div class="top-bar-item">
      <div class="top-bar-header">
        <span class="top-bar-name truncate">${m.model}</span>
        <span class="top-bar-val">${m.requests} req · ${fmtTokens(m.tokens)} tok</span>
      </div>
      <div class="top-bar"><div class="top-bar-fill" style="width:${Math.round((m.requests/maxReqs)*100)}%"></div></div>
    </div>
  `).join('')}</div>`;
}

// ═════════════════════════════════════════════════════════════════════════
// ACCOUNTS PAGE
// ═════════════════════════════════════════════════════════════════════════
async function loadAccounts() {
  try {
    state.accounts = await api.get('/api/accounts');
    renderAccounts('all');
    updateAccountsBadge(state.accounts.length);
  } catch (e) { toast('Failed to load accounts', 'error'); }
}

function updateAccountsBadge(n) {
  document.getElementById('accountsCount').textContent = n;
}

function renderAccounts(filter = 'all') {
  const grid = document.getElementById('accountsGrid');
  const accounts = filter === 'all' ? state.accounts : state.accounts.filter(a => a.provider === filter);

  if (!accounts.length) {
    grid.innerHTML = `<div class="empty-state">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      <p>${filter === 'all' ? 'No accounts yet' : 'No ' + filter + ' accounts'}</p>
      <span>Click "Add Account" to get started</span>
    </div>`;
    return;
  }

  grid.innerHTML = accounts.map(a => `
    <div class="account-card" data-id="${a.id}">
      ${!a.is_active ? '<div class="inactive-overlay"></div>' : ''}
      <div class="account-card-header">
        <div>
          <div class="account-name">${escHtml(a.name)}</div>
          <span class="provider-badge badge-${a.provider}">${a.provider}</span>
        </div>
        <div class="account-actions">
          <button class="btn-icon" onclick="editAccount('${a.id}')" title="Edit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="btn-icon btn-danger-icon" onclick="deleteAccount('${a.id}', '${escHtml(a.name)}')" title="Delete">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
          </button>
        </div>
      </div>
      <div class="account-key">${a.api_key_masked || '••••••••••••'}</div>
      <div class="account-meta">
        <span>Priority: <strong>${a.priority}</strong></span>
        ${a.base_url ? `<span title="${escHtml(a.base_url)}">Custom URL</span>` : ''}
      </div>
      <div class="account-footer">
        <label class="active-toggle" onclick="toggleActive('${a.id}', ${a.is_active})">
          <div class="toggle">
            <input type="checkbox" ${a.is_active ? 'checked' : ''} onclick="toggleActive('${a.id}', ${a.is_active}); event.stopPropagation()" />
            <div class="toggle-slider"></div>
          </div>
          ${a.is_active ? 'Active' : 'Inactive'}
        </label>
      </div>
    </div>
  `).join('');
}

async function toggleActive(id, currentlyActive) {
  try {
    await api.put(`/api/accounts/${id}`, { is_active: !currentlyActive });
    await loadAccounts();
  } catch (e) { toast('Failed to update account', 'error'); }
}

function editAccount(id) {
  const account = state.accounts.find(a => a.id === id);
  if (!account) return;
  state.editAccountId = id;
  document.getElementById('modalAccountTitle').textContent = 'Edit Account';
  document.getElementById('accountId').value         = id;
  document.getElementById('accountName').value       = account.name;
  document.getElementById('accountProvider').value   = account.provider;
  document.getElementById('accountApiKey').value     = '';
  document.getElementById('accountApiKey').placeholder = 'Leave blank to keep current key';
  document.getElementById('accountBaseUrl').value    = account.base_url || '';
  document.getElementById('accountPriority').value   = account.priority;
  document.getElementById('accountActive').checked   = !!account.is_active;
  openModal('modalAccount');
}

function openAddAccount() {
  state.editAccountId = null;
  document.getElementById('modalAccountTitle').textContent = 'Add API Account';
  document.getElementById('accountId').value       = '';
  document.getElementById('accountName').value     = '';
  document.getElementById('accountProvider').value = '';
  document.getElementById('accountApiKey').value   = '';
  document.getElementById('accountApiKey').placeholder = 'sk-... or AIza...';
  document.getElementById('accountBaseUrl').value  = '';
  document.getElementById('accountPriority').value = '0';
  document.getElementById('accountActive').checked = true;
  openModal('modalAccount');
}

async function saveAccount() {
  const id       = document.getElementById('accountId').value;
  const name     = document.getElementById('accountName').value.trim();
  const provider = document.getElementById('accountProvider').value;
  const api_key  = document.getElementById('accountApiKey').value.trim();
  const base_url = document.getElementById('accountBaseUrl').value.trim();
  const priority = parseInt(document.getElementById('accountPriority').value) || 0;
  const is_active= document.getElementById('accountActive').checked;

  if (!name)     return toast('Account name is required', 'error');
  if (!provider) return toast('Provider is required', 'error');
  if (!id && !api_key) return toast('API key is required', 'error');

  try {
    if (id) {
      const body = { name, provider, base_url, priority, is_active };
      if (api_key) body.api_key = api_key;
      await api.put(`/api/accounts/${id}`, body);
      toast('Account updated ✓', 'success');
    } else {
      await api.post('/api/accounts', { name, provider, api_key, base_url, priority, is_active });
      toast('Account added ✓', 'success');
    }
    closeAllModals();
    await loadAccounts();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

function deleteAccount(id, name) {
  confirm(`Delete account "${name}"?`, 'This cannot be undone.', async () => {
    try {
      await api.del(`/api/accounts/${id}`);
      toast('Account deleted', 'success');
      await loadAccounts();
    } catch (e) { toast('Failed to delete', 'error'); }
  });
}

// ═════════════════════════════════════════════════════════════════════════
// MODELS PAGE
// ═════════════════════════════════════════════════════════════════════════
const BUILTIN_MODELS = {
  openai:     [['gpt-4o','$2.50/$10'],['gpt-4o-mini','$0.15/$0.60'],['gpt-4.1','$2/$8'],['o1','$15/$60'],['o4-mini','$1.10/$4.40']],
  anthropic:  [['claude-opus-4-5','$15/$75'],['claude-sonnet-4-5','$3/$15'],['claude-3-5-haiku-20241022','$0.80/$4']],
  gemini:     [['gemini-2.5-pro','$1.25/$10'],['gemini-2.5-flash','$0.15/$0.60'],['gemini-2.0-flash','$0.10/$0.40']],
  groq:       [['llama-3.3-70b-versatile','$0.59/$0.79'],['llama-3.1-8b-instant','$0.05/$0.08'],['mixtral-8x7b-32768','$0.24/$0.24']],
  openrouter: [['openai/gpt-4o','varies'],['anthropic/claude-3-5-sonnet','varies'],['deepseek/deepseek-r1','varies']],
  ollama:     [['llama3.2','free'],['qwen2.5','free'],['deepseek-r1','free']],
};

async function loadModels() {
  try {
    const [models, accounts] = await Promise.all([api.get('/api/models'), api.get('/api/accounts')]);
    state.models   = models;
    state.accounts = accounts;
    renderModels(models, accounts);
    renderModelReference();
  } catch (e) { toast('Failed to load models', 'error'); }
}

function renderModels(models, accounts) {
  const tbody = document.getElementById('modelsBody');
  if (!models.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty">No aliases configured — create one to route with custom names</td></tr>';
    return;
  }
  tbody.innerHTML = models.map(m => {
    const acc = accounts.find(a => a.id === m.account_id);
    return `<tr>
      <td class="mono"><strong>${escHtml(m.alias)}</strong></td>
      <td><span class="provider-badge badge-${m.provider}">${m.provider}</span></td>
      <td class="mono" style="color:var(--text-secondary)">${escHtml(m.model_id)}</td>
      <td style="color:var(--text-muted)">${acc ? escHtml(acc.name) : 'Any'}</td>
      <td>
        <button class="btn-icon btn-danger-icon" onclick="deleteModel('${m.id}')" title="Delete">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
        </button>
      </td>
    </tr>`;
  }).join('');
}

function renderModelReference() {
  const el = document.getElementById('modelReference');
  el.innerHTML = Object.entries(BUILTIN_MODELS).map(([provider, models]) => `
    <div class="model-ref-group">
      <div class="model-ref-provider">${provider}</div>
      ${models.map(([id, cost]) => `
        <div class="model-ref-item">
          <span class="truncate">${id}</span>
          <span class="model-ref-cost">${cost}/1M</span>
        </div>
      `).join('')}
    </div>
  `).join('');
}

async function saveModel() {
  const alias    = document.getElementById('modelAlias').value.trim();
  const provider = document.getElementById('modelProvider').value;
  const model_id = document.getElementById('modelRealId').value.trim();
  if (!alias || !provider || !model_id) return toast('All fields are required', 'error');
  try {
    await api.post('/api/models', { alias, provider, model_id });
    toast('Alias created ✓', 'success');
    closeAllModals();
    await loadModels();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
}

async function deleteModel(id) {
  try {
    await api.del(`/api/models/${id}`);
    toast('Alias deleted', 'success');
    await loadModels();
  } catch (e) { toast('Failed to delete', 'error'); }
}

// ═════════════════════════════════════════════════════════════════════════
// ROUTING PAGE
// ═════════════════════════════════════════════════════════════════════════
async function loadRouting() {
  try {
    const [config, accounts] = await Promise.all([api.get('/api/routing'), api.get('/api/accounts')]);
    state.routing  = config;
    state.accounts = accounts;

    const strategy = config.strategy || 'priority';
    document.getElementById('stratPriority').checked = strategy === 'priority';
    document.getElementById('stratRR').checked        = strategy === 'round-robin';
    document.getElementById('fallbackEnabled').checked= config.fallbackEnabled !== false;
    document.getElementById('retryOnCodes').value     = (config.retryOn || [429,500,502,503]).join(', ');

    renderPriorityList(accounts);
  } catch (e) { toast('Failed to load routing config', 'error'); }
}

function renderPriorityList(accounts) {
  const el = document.getElementById('priorityList');
  const sorted = [...accounts].sort((a,b) => b.priority - a.priority);
  if (!sorted.length) {
    el.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem">No accounts configured</div>';
    return;
  }
  el.innerHTML = sorted.map((a,i) => `
    <div class="priority-item">
      <div class="priority-rank">${i+1}</div>
      <span class="provider-badge badge-${a.provider}">${a.provider}</span>
      <span class="priority-name">${escHtml(a.name)}</span>
      <span class="priority-score">Priority ${a.priority}</span>
      ${a.is_active
        ? '<span class="badge-status badge-success">active</span>'
        : '<span class="badge-status badge-error">inactive</span>'}
    </div>
  `).join('');
}

async function saveRouting() {
  const strategy = document.querySelector('input[name="strategy"]:checked')?.value || 'priority';
  const fallbackEnabled = document.getElementById('fallbackEnabled').checked;
  const retryOnStr = document.getElementById('retryOnCodes').value;
  const retryOn = retryOnStr.split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n));

  try {
    await api.put('/api/routing', { strategy, fallbackEnabled, retryOn });
    toast('Routing config saved ✓', 'success');
  } catch (e) { toast('Failed to save: ' + e.message, 'error'); }
}

// ═════════════════════════════════════════════════════════════════════════
// LOGS PAGE
// ═════════════════════════════════════════════════════════════════════════
async function loadLogs(page = 0) {
  state.logPage = page;
  const offset   = page * state.logLimit;
  const provider = state.logFilterProvider;
  const status   = state.logFilterStatus;

  try {
    const data = await api.get(`/api/logs?limit=${state.logLimit}&offset=${offset}`);
    state.logs     = data.logs;
    state.logTotal = data.total;

    // Client-side filter (since backend doesn't support it yet)
    let filtered = data.logs;
    if (provider) filtered = filtered.filter(l => l.provider === provider);
    if (status)   filtered = filtered.filter(l => l.status   === status);

    renderLogs(filtered);
    renderLogsPagination(data.total, page);
  } catch (e) { toast('Failed to load logs', 'error'); }
}

function renderLogs(logs) {
  const tbody = document.getElementById('logsBody');
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="empty">No requests logged yet</td></tr>';
    return;
  }
  tbody.innerHTML = logs.map(l => `
    <tr title="${l.error_message ? 'Error: ' + escHtml(l.error_message) : ''}">
      <td style="color:var(--text-muted)">${fmtTime(l.timestamp)}</td>
      <td class="mono truncate" style="max-width:160px">${escHtml(l.model || '—')}</td>
      <td><span class="provider-badge badge-${l.provider}">${l.provider || '—'}</span></td>
      <td style="color:var(--text-secondary)">${escHtml(l.account_name || '—')}</td>
      <td>${fmtTokens(l.prompt_tokens)}</td>
      <td>${fmtTokens(l.completion_tokens)}</td>
      <td><strong>${fmtTokens(l.total_tokens)}</strong></td>
      <td style="color:var(--green)">${fmtCost(l.cost_usd)}</td>
      <td style="color:var(--text-muted)">${fmtMs(l.latency_ms)}</td>
      <td><span class="badge-status badge-${l.status}">${l.status}</span></td>
    </tr>
  `).join('');
}

function renderLogsPagination(total, currentPage) {
  const pageCount = Math.ceil(total / state.logLimit);
  const el = document.getElementById('logsPagination');
  if (pageCount <= 1) { el.innerHTML = ''; return; }

  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    pages.push(`<button class="page-btn ${i===currentPage?'active':''}" onclick="loadLogs(${i})">${i+1}</button>`);
  }
  el.innerHTML = `
    <button class="page-btn" onclick="loadLogs(${currentPage-1})" ${currentPage===0?'disabled':''}>‹</button>
    ${pages.slice(Math.max(0,currentPage-2), Math.min(pageCount,currentPage+3)).join('')}
    <button class="page-btn" onclick="loadLogs(${currentPage+1})" ${currentPage===pageCount-1?'disabled':''}>›</button>
  `;
}

function exportLogs() {
  const logs = state.logs;
  if (!logs.length) return toast('No logs to export', 'info');
  const headers = ['timestamp','model','provider','account','prompt_tokens','completion_tokens','total_tokens','cost_usd','latency_ms','status','error_message'];
  const rows = logs.map(l => headers.map(h => JSON.stringify(l[h] ?? '')).join(','));
  const csv  = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = 'privrouter-logs.csv'; a.click();
  URL.revokeObjectURL(url);
  toast('Logs exported ✓', 'success');
}

async function clearLogs() {
  confirm('Clear all logs?', 'This will delete all request history permanently.', async () => {
    try {
      await api.del('/api/logs');
      toast('Logs cleared ✓', 'success');
      await loadLogs();
      if (state.page === 'overview') await loadOverview();
    } catch (e) { toast('Failed to clear logs', 'error'); }
  });
}

// ═════════════════════════════════════════════════════════════════════════
// MODAL SYSTEM
// ═════════════════════════════════════════════════════════════════════════
function openModal(id) {
  document.querySelectorAll('.modal').forEach(m => m.style.display = 'none');
  document.getElementById(id).style.display = 'flex';
  document.getElementById('modalOverlay').classList.add('open');
}
function closeAllModals() {
  document.getElementById('modalOverlay').classList.remove('open');
  setTimeout(() => document.querySelectorAll('.modal').forEach(m => m.style.display = 'none'), 200);
}

// Confirm dialog
function confirm(title, message, onOk) {
  document.getElementById('confirmTitle').textContent   = title;
  document.getElementById('confirmMessage').textContent = message;
  openModal('modalConfirm');
  document.getElementById('btnConfirmOk').onclick = () => { closeAllModals(); onOk(); };
}

document.getElementById('modalOverlay').addEventListener('click', e => {
  if (e.target === document.getElementById('modalOverlay')) closeAllModals();
});

// ═════════════════════════════════════════════════════════════════════════
// UTILITY
// ═════════════════════════════════════════════════════════════════════════
function escHtml(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Copy to clipboard
function copyText(text) {
  navigator.clipboard.writeText(text).then(() => toast('Copied!', 'success', 1500)).catch(() => {});
}

// ═════════════════════════════════════════════════════════════════════════
// EVENT LISTENERS
// ═════════════════════════════════════════════════════════════════════════

// Overview
document.getElementById('btnRefresh').addEventListener('click', () => loadPage(state.page));

// Accounts
document.getElementById('btnAddAccount').addEventListener('click', openAddAccount);
document.getElementById('btnSaveAccount').addEventListener('click', saveAccount);
document.getElementById('btnCancelAccount').addEventListener('click', closeAllModals);
document.getElementById('btnCloseAccountModal').addEventListener('click', closeAllModals);
document.getElementById('btnToggleKey').addEventListener('click', () => {
  const inp = document.getElementById('accountApiKey');
  inp.type = inp.type === 'password' ? 'text' : 'password';
});

// Models
document.getElementById('btnAddModel').addEventListener('click', () => {
  document.getElementById('modelAlias').value   = '';
  document.getElementById('modelProvider').value= '';
  document.getElementById('modelRealId').value  = '';
  openModal('modalModel');
});
document.getElementById('btnSaveModel').addEventListener('click', saveModel);
document.getElementById('btnCancelModel').addEventListener('click', closeAllModals);
document.getElementById('btnCloseModelModal').addEventListener('click', closeAllModals);

// Routing
document.getElementById('btnSaveRouting').addEventListener('click', saveRouting);

// Logs
document.getElementById('btnRefreshLogs').addEventListener('click', () => loadLogs(state.logPage));
document.getElementById('btnExportLogs').addEventListener('click', exportLogs);
document.getElementById('btnClearLogs').addEventListener('click', clearLogs);
document.getElementById('logFilterProvider').addEventListener('change', e => { state.logFilterProvider = e.target.value; loadLogs(0); });
document.getElementById('logFilterStatus').addEventListener('change',   e => { state.logFilterStatus   = e.target.value; loadLogs(0); });

// Confirm modal
document.getElementById('btnConfirmCancel').addEventListener('click', closeAllModals);
document.getElementById('btnCloseConfirm').addEventListener('click', closeAllModals);

// Copy endpoint
document.getElementById('btnCopyEndpoint').addEventListener('click', () => {
  copyText(document.getElementById('endpointUrl').textContent);
});

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeAllModals();
});

// ═════════════════════════════════════════════════════════════════════════
// INIT
// ═════════════════════════════════════════════════════════════════════════
async function init() {
  await checkStatus();
  navigate('overview');

  // Update endpoint URL
  document.getElementById('endpointUrl').textContent = `http://localhost:${location.port || 3717}/v1`;

  // Auto-refresh stats every 30s when on overview
  setInterval(() => {
    if (state.page === 'overview') loadOverview();
  }, 30_000);
}

init();
