import type { EarpieceConfig } from './hooks/use-config.js';

export const validateConfig = (patch: Partial<EarpieceConfig>): string | null => {
  if (patch.provider !== undefined && !['anthropic', 'gemini', 'zhipu', 'openai-compatible'].includes(patch.provider))
    return 'provider';
  if (patch.zhipuApiMode !== undefined && !['standard', 'coding'].includes(patch.zhipuApiMode)) return 'zhipuApiMode';
  for (const key of ['apiKey', 'model'] as const) {
    if (patch[key] !== undefined && (typeof patch[key] !== 'string' || !patch[key].trim())) return key;
  }
  for (const key of ['maxTokens', 'requestTimeoutMs'] as const) {
    if (patch[key] !== undefined && (!Number.isSafeInteger(patch[key]) || patch[key]! <= 0)) return key;
  }
  for (const key of ['minConfidence', 'targetThreshold'] as const) {
    if (patch[key] !== undefined && (!Number.isFinite(patch[key]) || patch[key]! < 0 || patch[key]! > 1)) return key;
  }
  if (patch.provider === 'openai-compatible' || (patch.provider === undefined && patch.baseUrl !== undefined)) {
    try {
      const url = new URL(patch.baseUrl ?? '');
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return 'baseUrl';
    } catch {
      return 'baseUrl';
    }
  }
  return null;
};
