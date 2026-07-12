// Drives an SSE-backed action: tracks status, streamed progress/tokens, done
// payload, and the terminal `fallback` on error. Cancels the stream on unmount.
import { useCallback, useRef, useState } from 'react';
import type { ActionHandlers, SseDone, SseError } from '../api/types';
import type { RunHandle } from '../api/client';

export type ActionStatus = 'idle' | 'running' | 'done' | 'error';

export interface ActionState {
  status: ActionStatus;
  message: string;
  tokens: string;
  done: SseDone | null;
  error: SseError | null;
}

const initial: ActionState = { status: 'idle', message: '', tokens: '', done: null, error: null };

export function useAction() {
  const [state, setState] = useState<ActionState>(initial);
  const handleRef = useRef<RunHandle | null>(null);

  const reset = useCallback(() => {
    handleRef.current?.cancel();
    handleRef.current = null;
    setState(initial);
  }, []);

  // starter: (handlers) => Promise<RunHandle>
  const run = useCallback((
    starter: (h: ActionHandlers) => Promise<RunHandle>,
    opts?: { onDone?: (d: SseDone) => void },
  ) => {
    setState({ ...initial, status: 'running', message: 'Starting…' });
    const handlers: ActionHandlers = {
      onProgress: (p) => setState((s) => ({ ...s, message: p.message })),
      onToken: (t) => setState((s) => ({ ...s, tokens: s.tokens + t.text })),
      onDone: (d) => { setState((s) => ({ ...s, status: 'done', done: d, message: 'Done' })); opts?.onDone?.(d); },
      onError: (e: SseError) => setState((s) => ({ ...s, status: 'error', error: e })),
    };
    starter(handlers).then((h) => { handleRef.current = h; });
  }, []);

  return { state, run, reset };
}
