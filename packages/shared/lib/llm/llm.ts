/* eslint-disable */
// @ts-nocheck
// Provider dispatch. The rest of the pipeline does not care which backend
// answers, only that it gets {for_me, intent, reply, alt}.

import { suggestReply as suggestReplyAnthropic, completeText } from './claude-client.js';
import {
  suggestReplyOpenAICompatible,
  completeTextOpenAICompatible,
  DEFAULT_BASE_URL,
} from './openai-compatible-client.js';
import { suggestReplyGemini, completeTextGemini } from './gemini-client.js';
import { TRANSLATE_SYSTEM, buildTranslateMessage, cleanTranslation } from './translate.js';
import { ZHIPU_BASE_URL } from './config.js';

export { DEFAULT_BASE_URL };

export function suggestReply(cfg, call) {
  if (cfg.provider === 'gemini') {
    return suggestReplyGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      maxTokens: cfg.maxTokens,
      ...call,
    });
  }
  if (cfg.provider === 'openai-compatible' || cfg.provider === 'zhipu') {
    return suggestReplyOpenAICompatible({
      apiKey: cfg.apiKey,
      baseUrl: cfg.provider === 'zhipu' ? ZHIPU_BASE_URL : cfg.baseUrl,
      model: cfg.model,
      maxTokens: cfg.maxTokens,
      disableThinking: cfg.disableThinking !== false,
      ...call,
    });
  }
  return suggestReplyAnthropic({
    apiKey: cfg.apiKey,
    model: cfg.model,
    maxTokens: cfg.maxTokens,
    ...call,
  });
}

// Translation is a fraction of the work a suggestion is, so it gets its own
// small budget rather than the suggestion one.
const TRANSLATE_MAX_TOKENS = 220;

export async function translate(cfg, text, signal) {
  const args = {
    model: cfg.model,
    maxTokens: TRANSLATE_MAX_TOKENS,
    system: TRANSLATE_SYSTEM,
    user: buildTranslateMessage(text),
    signal,
  };

  let raw;
  if (cfg.provider === 'gemini') {
    raw = await completeTextGemini({ apiKey: cfg.apiKey, ...args });
  } else if (cfg.provider === 'openai-compatible' || cfg.provider === 'zhipu') {
    raw = await completeTextOpenAICompatible({
      apiKey: cfg.apiKey,
      baseUrl: cfg.provider === 'zhipu' ? ZHIPU_BASE_URL : cfg.baseUrl,
      disableThinking: cfg.disableThinking !== false,
      ...args,
    });
  } else {
    raw = await completeText({ apiKey: cfg.apiKey, ...args });
  }

  return cleanTranslation(raw);
}
