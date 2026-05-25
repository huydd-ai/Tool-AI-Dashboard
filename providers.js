/**
 * providers.js — Provider format adapters
 * Handles: OpenAI, Anthropic, Gemini, Groq, OpenRouter, Ollama
 *
 * All providers expose:
 *   buildRequest(account, body, path)  → { url, headers, body }
 *   parseResponse(providerRes, model)  → OpenAI-compatible response object
 *   isOpenAICompat(provider)           → bool (for direct stream piping)
 */

// ── Base URLs ──────────────────────────────────────────────────────────────
const BASE_URLS = {
  openai:     'https://api.openai.com',
  groq:       'https://api.groq.com/openai',
  openrouter: 'https://openrouter.ai/api',
  ollama:     'http://localhost:11434',
};

const OPENAI_COMPAT = new Set(['openai', 'groq', 'openrouter', 'ollama']);

function isOpenAICompat(provider) {
  return OPENAI_COMPAT.has(provider);
}

// ── Stream reader helper ───────────────────────────────────────────────────
async function* readLines(body) {
  const decoder = new TextDecoder();
  const reader  = body.getReader();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { if (buf) yield buf; break; }
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) yield line;
    }
  } finally { reader.releaseLock(); }
}

// ═══════════════════════════════════════════════════════════════════════════
// OpenAI-Compatible (OpenAI, Groq, OpenRouter, Ollama)
// ═══════════════════════════════════════════════════════════════════════════
function buildOpenAIRequest(account, body, reqPath) {
  const base = account.base_url?.trim() || BASE_URLS[account.provider] || BASE_URLS.openai;
  const url  = `${base}${reqPath}`;

  const headers = {
    'Content-Type':  'application/json',
    'Authorization': `Bearer ${account.api_key}`,
  };
  if (account.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'http://localhost:3717';
    headers['X-Title']      = 'PrivRouter';
  }

  // Request usage stats in stream mode
  let sendBody = body;
  if (body.stream) {
    sendBody = { ...body, stream_options: { include_usage: true } };
  }

  return { url, headers, body: sendBody };
}

// For non-streaming OpenAI-compat, response is already OpenAI format — pass through
async function parseOpenAIResponse(response) {
  return response.json();
}

// Stream: pipe SSE through, collecting tokens from usage chunk
async function streamOpenAI(providerRes, clientRes, onDone) {
  clientRes.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  clientRes.setHeader('Cache-Control', 'no-cache');
  clientRes.setHeader('Connection', 'keep-alive');

  let promptTokens = 0, completionTokens = 0;

  for await (const line of readLines(providerRes.body)) {
    if (!line.startsWith('data: ')) continue;
    const raw = line.slice(6).trim();
    if (raw === '[DONE]') {
      clientRes.write('data: [DONE]\n\n');
      break;
    }
    try {
      const obj = JSON.parse(raw);
      if (obj.usage) {
        promptTokens     = obj.usage.prompt_tokens     || promptTokens;
        completionTokens = obj.usage.completion_tokens || completionTokens;
      }
    } catch (_) {}
    clientRes.write(`${line}\n\n`);
  }

  onDone(promptTokens, completionTokens);
}

// ═══════════════════════════════════════════════════════════════════════════
// Anthropic
// ═══════════════════════════════════════════════════════════════════════════
function buildAnthropicRequest(account, body, _reqPath) {
  const base = account.base_url?.trim() || 'https://api.anthropic.com';
  const url  = `${base}/v1/messages`;

  const headers = {
    'Content-Type':      'application/json',
    'x-api-key':         account.api_key,
    'anthropic-version': '2023-06-01',
  };

  const messages = body.messages || [];
  const system   = messages.filter(m => m.role === 'system').map(m =>
    typeof m.content === 'string' ? m.content : m.content.map(c => c.text || '').join('')
  ).join('\n');

  const chat = messages.filter(m => m.role !== 'system').map(m => ({
    role:    m.role === 'assistant' ? 'assistant' : 'user',
    content: typeof m.content === 'string'
      ? m.content
      : m.content.map(c => c.type === 'image_url'
          ? { type: 'image', source: { type: 'url', url: c.image_url?.url } }
          : { type: 'text', text: c.text || '' }
        ),
  }));

  const anthBody = {
    model:      body.model,
    max_tokens: body.max_tokens || 8096,
    messages:   chat,
  };
  if (system)                        anthBody.system      = system;
  if (body.temperature !== undefined) anthBody.temperature = body.temperature;
  if (body.top_p       !== undefined) anthBody.top_p       = body.top_p;
  if (body.stop)                      anthBody.stop_sequences = Array.isArray(body.stop) ? body.stop : [body.stop];
  if (body.stream)                    anthBody.stream      = true;

  return { url, headers, body: anthBody };
}

async function parseAnthropicResponse(response, model) {
  const data = await response.json();
  if (data.type === 'error') throw new Error(data.error?.message || 'Anthropic error');

  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('');

  return {
    id:      data.id || ('anthropic-' + Date.now()),
    object:  'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index:         0,
      message:       { role: 'assistant', content: text },
      finish_reason: data.stop_reason === 'end_turn' ? 'stop' : (data.stop_reason || 'stop'),
    }],
    usage: {
      prompt_tokens:     data.usage?.input_tokens  || 0,
      completion_tokens: data.usage?.output_tokens || 0,
      total_tokens:      (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
    },
  };
}

async function streamAnthropic(providerRes, clientRes, model, onDone) {
  clientRes.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  clientRes.setHeader('Cache-Control', 'no-cache');
  clientRes.setHeader('Connection', 'keep-alive');

  const id = 'chatcmpl-' + Date.now();
  let promptTokens = 0, completionTokens = 0, eventType = '';

  // Send role delta first
  clientRes.write(`data: ${JSON.stringify({
    id, object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
  })}\n\n`);

  for await (const line of readLines(providerRes.body)) {
    if (line.startsWith('event: ')) { eventType = line.slice(7).trim(); continue; }
    if (!line.startsWith('data: '))  continue;
    const raw = line.slice(6).trim();
    if (!raw) continue;
    try {
      const obj = JSON.parse(raw);
      if (eventType === 'message_start') {
        promptTokens = obj.message?.usage?.input_tokens || 0;
      } else if (eventType === 'content_block_delta' && obj.delta?.type === 'text_delta') {
        clientRes.write(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000), model,
          choices: [{ index: 0, delta: { content: obj.delta.text }, finish_reason: null }],
        })}\n\n`);
      } else if (eventType === 'message_delta') {
        completionTokens = obj.usage?.output_tokens || 0;
        const reason = obj.delta?.stop_reason === 'end_turn' ? 'stop' : (obj.delta?.stop_reason || 'stop');
        clientRes.write(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000), model,
          choices: [{ index: 0, delta: {}, finish_reason: reason }],
        })}\n\n`);
      } else if (eventType === 'message_stop') {
        clientRes.write('data: [DONE]\n\n');
      }
    } catch (_) {}
  }

  onDone(promptTokens, completionTokens);
}

// ═══════════════════════════════════════════════════════════════════════════
// Google Gemini
// ═══════════════════════════════════════════════════════════════════════════
function openAIMessagesToGemini(messages) {
  const contents = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    const role  = m.role === 'assistant' ? 'model' : 'user';
    const parts = typeof m.content === 'string'
      ? [{ text: m.content }]
      : m.content.map(c => c.type === 'image_url'
          ? { inlineData: { mimeType: 'image/jpeg', data: c.image_url?.url?.split(',')[1] || '' } }
          : { text: c.text || '' }
        );
    contents.push({ role, parts });
  }
  return contents;
}

function buildGeminiRequest(account, body, _reqPath, streaming = false) {
  const base    = account.base_url?.trim() || 'https://generativelanguage.googleapis.com';
  const action  = streaming ? 'streamGenerateContent' : 'generateContent';
  const altParam= streaming ? '&alt=sse' : '';
  const url     = `${base}/v1beta/models/${body.model}:${action}?key=${account.api_key}${altParam}`;

  const headers = { 'Content-Type': 'application/json' };

  const messages = body.messages || [];
  const sysTexts = messages.filter(m => m.role === 'system')
    .map(m => typeof m.content === 'string' ? m.content : m.content.map(c => c.text||'').join(''))
    .join('\n');

  const gemBody = {
    contents:         openAIMessagesToGemini(messages),
    generationConfig: {},
  };
  if (sysTexts)                      gemBody.systemInstruction         = { parts: [{ text: sysTexts }] };
  if (body.max_tokens !== undefined) gemBody.generationConfig.maxOutputTokens = body.max_tokens;
  if (body.temperature!== undefined) gemBody.generationConfig.temperature    = body.temperature;
  if (body.top_p      !== undefined) gemBody.generationConfig.topP           = body.top_p;
  if (body.stop) {
    gemBody.generationConfig.stopSequences = Array.isArray(body.stop) ? body.stop : [body.stop];
  }

  return { url, headers, body: gemBody };
}

async function parseGeminiResponse(response, model) {
  const data = await response.json();
  if (data.error) throw new Error(data.error.message || 'Gemini error');

  const text    = data.candidates?.[0]?.content?.parts?.map(p => p.text||'').join('') || '';
  const reason  = data.candidates?.[0]?.finishReason;
  const usage   = data.usageMetadata || {};

  return {
    id:      'gemini-' + Date.now(),
    object:  'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index:         0,
      message:       { role: 'assistant', content: text },
      finish_reason: reason === 'STOP' ? 'stop' : (reason?.toLowerCase() || 'stop'),
    }],
    usage: {
      prompt_tokens:     usage.promptTokenCount     || 0,
      completion_tokens: usage.candidatesTokenCount || 0,
      total_tokens:      usage.totalTokenCount      || 0,
    },
  };
}

async function streamGemini(providerRes, clientRes, model, onDone) {
  clientRes.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  clientRes.setHeader('Cache-Control', 'no-cache');
  clientRes.setHeader('Connection', 'keep-alive');

  const id = 'chatcmpl-' + Date.now();
  let promptTokens = 0, completionTokens = 0, sentDone = false;

  for await (const line of readLines(providerRes.body)) {
    if (!line.startsWith('data: ')) continue;
    const raw = line.slice(6).trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      const obj    = JSON.parse(raw);
      const usage  = obj.usageMetadata;
      if (usage) {
        promptTokens     = usage.promptTokenCount     || promptTokens;
        completionTokens = usage.candidatesTokenCount || completionTokens;
      }
      const text   = obj.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('') || '';
      const reason = obj.candidates?.[0]?.finishReason;

      if (text) {
        clientRes.write(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk',
          created: Math.floor(Date.now()/1000), model,
          choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
        })}\n\n`);
      }
      if (reason && reason !== 'FINISH_REASON_UNSPECIFIED' && !sentDone) {
        clientRes.write(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk',
          created: Math.floor(Date.now()/1000), model,
          choices: [{ index: 0, delta: {}, finish_reason: reason === 'STOP' ? 'stop' : reason.toLowerCase() }],
        })}\n\n`);
        clientRes.write('data: [DONE]\n\n');
        sentDone = true;
      }
    } catch (_) {}
  }

  if (!sentDone) clientRes.write('data: [DONE]\n\n');
  onDone(promptTokens, completionTokens);
}

// ═══════════════════════════════════════════════════════════════════════════
// Unified interface
// ═══════════════════════════════════════════════════════════════════════════
function buildRequest(account, body, reqPath) {
  const p = account.provider;
  if (p === 'anthropic') return buildAnthropicRequest(account, body, reqPath);
  if (p === 'gemini')    return buildGeminiRequest(account, body, reqPath, !!body.stream);
  return buildOpenAIRequest(account, body, reqPath);
}

async function parseResponse(account, response, model) {
  const p = account.provider;
  if (p === 'anthropic') return parseAnthropicResponse(response, model);
  if (p === 'gemini')    return parseGeminiResponse(response, model);
  return parseOpenAIResponse(response);
}

async function streamResponse(account, providerRes, clientRes, model, onDone) {
  const p = account.provider;
  if (p === 'anthropic') return streamAnthropic(providerRes, clientRes, model, onDone);
  if (p === 'gemini')    return streamGemini(providerRes, clientRes, model, onDone);
  return streamOpenAI(providerRes, clientRes, onDone);
}

module.exports = { buildRequest, parseResponse, streamResponse, isOpenAICompat, BASE_URLS };
