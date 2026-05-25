/**
 * Model pricing table — USD per 1 million tokens
 * Updated: 2025
 */
const PRICING = {
  // ──── OpenAI ────────────────────────────────────────────
  'gpt-4o':                        { input: 2.50,  output: 10.00 },
  'gpt-4o-2024-11-20':             { input: 2.50,  output: 10.00 },
  'gpt-4o-2024-08-06':             { input: 2.50,  output: 10.00 },
  'gpt-4o-mini':                   { input: 0.15,  output: 0.60  },
  'gpt-4o-mini-2024-07-18':        { input: 0.15,  output: 0.60  },
  'gpt-4.1':                       { input: 2.00,  output: 8.00  },
  'gpt-4.1-mini':                  { input: 0.40,  output: 1.60  },
  'gpt-4.1-nano':                  { input: 0.10,  output: 0.40  },
  'gpt-4-turbo':                   { input: 10.00, output: 30.00 },
  'gpt-4-turbo-preview':           { input: 10.00, output: 30.00 },
  'gpt-4':                         { input: 30.00, output: 60.00 },
  'gpt-3.5-turbo':                 { input: 0.50,  output: 1.50  },
  'o1':                            { input: 15.00, output: 60.00 },
  'o1-2024-12-17':                 { input: 15.00, output: 60.00 },
  'o1-mini':                       { input: 3.00,  output: 12.00 },
  'o1-mini-2024-09-12':            { input: 3.00,  output: 12.00 },
  'o1-pro':                        { input: 150.00,output: 600.00},
  'o3':                            { input: 10.00, output: 40.00 },
  'o3-mini':                       { input: 1.10,  output: 4.40  },
  'o4-mini':                       { input: 1.10,  output: 4.40  },

  // ──── Anthropic ─────────────────────────────────────────
  'claude-opus-4-5':               { input: 15.00, output: 75.00 },
  'claude-sonnet-4-5':             { input: 3.00,  output: 15.00 },
  'claude-3-7-sonnet-20250219':    { input: 3.00,  output: 15.00 },
  'claude-3-5-sonnet-20241022':    { input: 3.00,  output: 15.00 },
  'claude-3-5-sonnet-20240620':    { input: 3.00,  output: 15.00 },
  'claude-3-5-haiku-20241022':     { input: 0.80,  output: 4.00  },
  'claude-3-opus-20240229':        { input: 15.00, output: 75.00 },
  'claude-3-sonnet-20240229':      { input: 3.00,  output: 15.00 },
  'claude-3-haiku-20240307':       { input: 0.25,  output: 1.25  },

  // ──── Google Gemini ─────────────────────────────────────
  'gemini-2.5-pro':                   { input: 1.25,  output: 10.00 },
  'gemini-2.5-pro-preview-05-06':     { input: 1.25,  output: 10.00 },
  'gemini-2.5-flash':                 { input: 0.15,  output: 0.60  },
  'gemini-2.5-flash-preview-04-17':   { input: 0.15,  output: 0.60  },
  'gemini-2.0-flash':                 { input: 0.10,  output: 0.40  },
  'gemini-2.0-flash-lite':            { input: 0.075, output: 0.30  },
  'gemini-2.0-flash-exp':             { input: 0.00,  output: 0.00  },
  'gemini-1.5-pro':                   { input: 1.25,  output: 5.00  },
  'gemini-1.5-flash':                 { input: 0.075, output: 0.30  },
  'gemini-1.5-flash-8b':              { input: 0.0375,output: 0.15  },

  // ──── Groq ──────────────────────────────────────────────
  'llama-3.3-70b-versatile':       { input: 0.59,  output: 0.79  },
  'llama-3.3-70b-specdec':         { input: 0.59,  output: 0.99  },
  'llama-3.1-70b-versatile':       { input: 0.59,  output: 0.79  },
  'llama-3.1-8b-instant':          { input: 0.05,  output: 0.08  },
  'llama3-70b-8192':               { input: 0.59,  output: 0.79  },
  'llama3-8b-8192':                { input: 0.05,  output: 0.08  },
  'mixtral-8x7b-32768':            { input: 0.24,  output: 0.24  },
  'gemma2-9b-it':                  { input: 0.20,  output: 0.20  },
  'gemma-7b-it':                   { input: 0.10,  output: 0.10  },
  'deepseek-r1-distill-llama-70b': { input: 0.75,  output: 0.99  },
  'qwen-qwq-32b':                  { input: 0.29,  output: 0.39  },

  // ──── OpenRouter (common models) ─────────────────────────
  'meta-llama/llama-3.3-70b-instruct': { input: 0.12, output: 0.30 },
  'mistralai/mistral-7b-instruct':     { input: 0.03, output: 0.055},
  'deepseek/deepseek-r1':              { input: 0.50, output: 2.18 },
  'deepseek/deepseek-chat':            { input: 0.14, output: 0.28 },

  // ──── Ollama (free, local) ───────────────────────────────
  '_ollama_default':               { input: 0.00,  output: 0.00  },

  // ──── Fallback ───────────────────────────────────────────
  '_default':                      { input: 1.00,  output: 3.00  },
};

/**
 * Calculate cost in USD for a request
 * @param {string} model - Model ID
 * @param {string} provider - Provider name (for ollama special case)
 * @param {number} promptTokens
 * @param {number} completionTokens
 * @returns {number} cost in USD
 */
function calculateCost(model, provider, promptTokens, completionTokens) {
  if (provider === 'ollama') return 0;

  let pricing = PRICING[model];

  if (!pricing) {
    // Try prefix match
    for (const key of Object.keys(PRICING)) {
      if (!key.startsWith('_') && model.startsWith(key)) {
        pricing = PRICING[key];
        break;
      }
    }
  }

  if (!pricing) pricing = PRICING['_default'];

  const inputCost  = (promptTokens     / 1_000_000) * pricing.input;
  const outputCost = (completionTokens / 1_000_000) * pricing.output;
  return Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000;
}

/**
 * Get pricing info for a model
 */
function getPricing(model, provider) {
  if (provider === 'ollama') return { input: 0, output: 0 };
  let p = PRICING[model];
  if (!p) {
    for (const key of Object.keys(PRICING)) {
      if (!key.startsWith('_') && model.startsWith(key)) { p = PRICING[key]; break; }
    }
  }
  return p || PRICING['_default'];
}

module.exports = { PRICING, calculateCost, getPricing };
