/* eslint-disable */
// @ts-nocheck
// Google Gemini (Generative Language API) client.
//
// The Gemini REST API is quite different from both Anthropic and OpenAI:
//   - Auth via ?key= query param (not a header)
//   - Endpoint: POST /v1beta/models/{model}:generateContent
//   - Request/response shapes differ (contents[], candidates[])
//   - JSON mode via responseMimeType, not response_format
//
// This client adapts Gemini to the same suggestReply / completeText contract
// used by the Anthropic and OpenAI-compatible clients.

import { SYSTEM_PROMPT, buildUserMessage } from './prompt.js';
import { ApiError } from './claude-client.js';
import { normalizeSuggestion, emptySuggestion } from './suggestion.js';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
export const GEMINI_DEFAULT_MODEL = 'gemini-2.0-flash';

// Known Gemini models (the API has no public /models listing endpoint that
// is usable without OAuth, so we provide a curated list).
export const GEMINI_MODELS = [
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', free: false },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', free: false },
  { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', free: false },
  { id: 'gemini-2.0-flash-lite', name: 'Gemini 2.0 Flash Lite', free: false },
  { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', free: false },
  { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', free: false },
];

function geminiUrl(model, apiKey) {
  return `${GEMINI_BASE_URL}/v1beta/models/${model}:generateContent?key=${apiKey}`;
}

/**
 * Suggestion round trip via Gemini generateContent.
 */
export async function suggestReplyGemini({
  apiKey,
  model,
  maxTokens,
  transcript,
  incoming,
  userName,
  detection,
  glossary = [],
  scenario = null,
  forced = false,
  signal,
}) {
  if (!apiKey) throw new ApiError('No API key set. Open the extension popup.', { status: 0 });
  if (!model) throw new ApiError('No model set. Open the extension popup.', { status: 0 });

  const userMessage = buildUserMessage({ transcript, incoming, userName, detection, glossary, scenario, forced });

  const body = {
    systemInstruction: {
      parts: [{ text: SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userMessage }],
      },
    ],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: maxTokens,
      responseMimeType: 'application/json',
    },
  };

  const res = await fetch(geminiUrl(model, apiKey), {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = '';
    try {
      const err = await res.json();
      detail = err?.error?.message || '';
    } catch {
      detail = await res.text().catch(() => '');
    }
    const retriable = res.status === 429 || res.status >= 500;
    throw new ApiError(detail || `Gemini API ${res.status}`, { status: res.status, retriable });
  }

  const json = await res.json();
  const text = extractText(json);

  if (!text && json?.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
    throw new ApiError(`Answer was cut off at the ${maxTokens}-token cap. Raise "Max reply tokens" in settings.`, {
      status: 0,
    });
  }

  return {
    ...parseGeminiJson(text),
    usage: extractUsage(json),
  };
}

/**
 * Plain text round trip for translation and other simple tasks.
 */
export async function completeTextGemini({ apiKey, model, maxTokens, system, user, signal }) {
  if (!apiKey) throw new ApiError('No API key set. Open the extension popup.', { status: 0 });
  if (!model) throw new ApiError('No model set. Open the extension popup.', { status: 0 });

  const body = {
    systemInstruction: {
      parts: [{ text: system }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: user }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: maxTokens,
    },
  };

  const res = await fetch(geminiUrl(model, apiKey), {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error?.message || '';
    } catch {
      detail = await res.text().catch(() => '');
    }
    throw new ApiError(detail || `Gemini API ${res.status}`, {
      status: res.status,
      retriable: res.status === 429 || res.status >= 500,
    });
  }

  const json = await res.json();
  if (json?.candidates?.[0]?.finishReason === 'MAX_TOKENS')
    throw new ApiError('The model cut off its answer. Try a model with a larger output budget.', { status: 0 });
  return extractText(json);
}

// ---------------------------------------------------------------- helpers

function extractText(json) {
  const candidates = json?.candidates || [];
  if (candidates.length === 0) return '';
  const parts = candidates[0]?.content?.parts || [];
  return parts
    .filter(p => p.text)
    .map(p => p.text)
    .join('');
}

function extractUsage(json) {
  const meta = json?.usageMetadata;
  if (!meta) return null;
  return {
    input_tokens: meta.promptTokenCount ?? 0,
    output_tokens: meta.candidatesTokenCount ?? 0,
  };
}

function parseGeminiJson(raw) {
  const fallback = emptySuggestion();
  if (!raw) return fallback;

  let text = String(raw).trim();
  // Gemini sometimes wraps JSON in markdown fences
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();

  const start = text.indexOf('{');
  if (start === -1) return fallback;

  // Walk to matching brace
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return fallback;

  try {
    return normalizeSuggestion(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return fallback;
  }
}
