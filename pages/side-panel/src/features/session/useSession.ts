import { t } from '@extension/i18n';
import { splitTranscriptParagraphs, transcriptTranslationKey } from '@extension/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScenarioInfo, Suggestion, Translation, Turn } from '../types';

type SessionState = {
  listening: boolean;
  paused: boolean;
  status: string;
  error: string;
  warning: string;
  debugMode: boolean;
  scenarios: ScenarioInfo[];
  activeScenario: string;
  suggestion: Suggestion | null;
  thinking: boolean;
  turns: Turn[];
  translations: Record<string, Translation>;
  notice: string;
  source: string;
  interim: string;
  busy: boolean;
  autoSuggest: boolean;
};
const INITIAL: SessionState = {
  listening: false,
  paused: false,
  status: '',
  error: '',
  warning: '',
  debugMode: false,
  scenarios: [],
  activeScenario: '',
  suggestion: null,
  thinking: false,
  turns: [],
  translations: {},
  notice: '',
  source: '',
  interim: '',
  busy: true,
  autoSuggest: true,
};

export const useSession = () => {
  const [state, setState] = useState<SessionState>(INITIAL);
  const operation = useRef(false);
  const requestId = useRef(0);
  const patch = useCallback((p: Partial<SessionState>) => setState(s => ({ ...s, ...p })), []);
  const send = useCallback(async (message: Record<string, unknown>) => {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || t('requestFailed'));
    return result;
  }, []);

  useEffect(() => {
    let disposed = false;
    let revision = 0;
    const handleMessage = (msg: Record<string, unknown> | null) => {
      if (msg?.panel !== true) return;
      revision++;
      const id = typeof msg.requestId === 'number' ? msg.requestId : null;
      if (id !== null) {
        if (id < requestId.current) return;
        requestId.current = id;
      }
      switch (msg.type) {
        case 'status':
          if (msg.status === 'error') patch({ error: String(msg.detail || t('requestFailed')), thinking: false });
          else if (msg.status === 'listening') patch({ listening: true, paused: false, status: '', error: '' });
          else if (msg.status === 'idle')
            patch({
              listening: false,
              paused: Boolean(msg.paused),
              status: '',
              warning: '',
              interim: '',
              thinking: false,
            });
          break;
        case 'thinking':
          patch({ thinking: true, suggestion: null, error: '' });
          break;
        case 'suggestion-finished':
          patch({ thinking: false });
          break;
        case 'session-reset':
          patch({
            turns: [],
            translations: {},
            interim: '',
            source: 'speech',
            thinking: false,
            suggestion: null,
            notice: '',
          });
          break;
        case 'dismiss':
          patch({ thinking: false, suggestion: null, notice: '' });
          break;
        case 'suggestion':
          patch({ thinking: false, suggestion: msg.suggestion as Suggestion, notice: '' });
          break;
        case 'not-for-me':
          patch({ thinking: false, suggestion: null, notice: t('panelNotForMe') });
          break;
        case 'source':
          patch({ source: String(msg.source || '') });
          break;
        case 'interim':
          patch({ interim: String(msg.text || '') });
          break;
        case 'turn': {
          const turn = msg.turn as Turn;
          setState(s => {
            const previous = s.turns.find(item => item.id === turn.id);
            const translations = { ...s.translations };
            if (previous?.text !== turn.text) {
              for (const key of Object.keys(translations)) {
                if (key === String(turn.id) || key.startsWith(`${turn.id}:`)) delete translations[key];
              }
            }
            return {
              ...s,
              interim: '',
              translations,
              turns: previous
                ? s.turns.map(item => (item.id === turn.id ? turn : item))
                : [...s.turns.slice(-11), turn],
            };
          });
          break;
        }
        case 'translation':
          setState(s => {
            const turn = s.turns.find(turn => turn.id === msg.turnId);
            const paragraph = typeof msg.paragraph === 'number' ? msg.paragraph : undefined;
            const origin =
              paragraph === undefined ? turn?.text : splitTranscriptParagraphs(turn?.text || '')[paragraph];
            if (origin !== msg.origin) return s;
            return {
              ...s,
              translations: {
                ...s.translations,
                [transcriptTranslationKey(Number(msg.turnId), paragraph)]: {
                  vi: String(msg.vi || ''),
                  origin: String(msg.origin || ''),
                  pending: Boolean(msg.pending),
                  error: String(msg.error || ''),
                },
              },
            };
          });
          break;
        case 'warning':
          patch({ warning: String(msg.warning || '') });
          break;
        case 'debug-mode':
          patch({ debugMode: Boolean(msg.on) });
          break;
        case 'config-changed': {
          const config = msg.config as Record<string, unknown>;
          patch({
            activeScenario: String(config.activeScenario || ''),
            debugMode: Boolean(config.debugAllRemote),
            autoSuggest: config.autoSuggest !== false,
          });
          break;
        }
      }
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    const hydrate = async () => {
      // An event received while fetching invalidates the entire snapshot. Retry
      // instead of allowing older state to overwrite newer broadcasts.
      for (let attempt = 0; attempt < 4 && !disposed; attempt++) {
        const before = revision;
        const res = await send({ type: 'get-state' });
        if (disposed) return;
        if (before !== revision) continue;
        requestId.current = res.requestId ?? 0;
        patch({
          listening: Boolean(res.listening),
          paused: Boolean(res.paused),
          error: res.lastError || '',
          debugMode: Boolean(res.config?.debugAllRemote),
          activeScenario: res.config?.activeScenario || '',
          autoSuggest: res.config?.autoSuggest !== false,
          turns: res.turns ?? [],
          suggestion: res.lastSuggestion ?? null,
          thinking: Boolean(res.thinking),
          source: res.source || '',
          translations: res.translations ?? {},
        });
        break;
      }
    };
    void hydrate()
      .catch(error => {
        if (!disposed) patch({ error: error.message });
      })
      .finally(() => {
        if (!disposed) patch({ busy: false });
      });
    void send({ type: 'list-scenarios' })
      .then(res => {
        if (!disposed) patch({ scenarios: res.scenarios });
      })
      .catch(error => {
        if (!disposed) patch({ error: error.message });
      });
    return () => {
      disposed = true;
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, [patch, send]);

  const toggleListening = async () => {
    if (operation.current || state.busy) return;
    operation.current = true;
    patch({ busy: true, error: '', status: state.listening ? t('panelStopping') : t('panelStarting') });
    try {
      if (state.listening) {
        const result = await send({ type: 'pause' });
        patch({ listening: false, paused: Boolean(result.paused), thinking: false });
      } else if (state.paused) {
        await send({ type: 'resume' });
        patch({ listening: true, paused: false });
      } else {
        const origin = Number(new URLSearchParams(window.location.search).get('tabId'));
        const [tab] = origin > 0 ? [{ id: origin }] : await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) throw new Error(t('panelNoTab'));
        await send({ type: 'start', tabId: tab.id });
        patch({ listening: true, paused: false });
      }
    } catch (error) {
      patch({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      operation.current = false;
      patch({ busy: false, status: '' });
    }
  };
  const endListening = async () => {
    if (operation.current) return;
    operation.current = true;
    patch({ busy: true, error: '' });
    try {
      await send({ type: 'stop' });
      patch({ listening: false, paused: false, thinking: false });
    } catch (error) {
      patch({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      operation.current = false;
      patch({ busy: false });
    }
  };
  const suggestTurn = async (id?: number) => {
    if (state.thinking) return;
    patch({ thinking: true, error: '' });
    try {
      await send({ type: 'force-suggest', ...(id === undefined ? {} : { turnId: id }) });
    } catch (error) {
      patch({ thinking: false, error: error instanceof Error ? error.message : String(error) });
    }
  };
  const translateTurn = useCallback(
    async (id: number, paragraph?: number) => {
      try {
        await send({ type: 'translate-turn', turnId: id, paragraph });
      } catch (error) {
        patch({ error: error instanceof Error ? error.message : String(error) });
      }
    },
    [send, patch],
  );
  const changeScenario = async (id: string) => {
    try {
      await send({ type: 'set-config', patch: { activeScenario: id } });
      patch({ activeScenario: id });
    } catch (error) {
      patch({ error: error instanceof Error ? error.message : String(error) });
    }
  };
  const setAutoSuggest = async (on: boolean) => {
    patch({ autoSuggest: on });
    try {
      await send({ type: 'set-config', patch: { autoSuggest: on } });
    } catch (error) {
      patch({ error: error instanceof Error ? error.message : String(error) });
    }
  };
  return {
    ...state,
    toggleListening,
    endListening,
    answerLast: () => suggestTurn(),
    suggestTurn,
    translateTurn,
    changeScenario,
    setAutoSuggest,
  };
};

export const useAutoScroll = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  const pinned = useRef(true);
  const onScroll = () => {
    const pane = ref.current;
    if (pane) pinned.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60;
  };
  const onContentGrows = useCallback(() => {
    const pane = ref.current;
    if (pane && pinned.current) pane.scrollTop = pane.scrollHeight;
  }, []);
  return { ref, onScroll, onContentGrows };
};
export type { SessionState };
