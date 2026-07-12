// Typed API client for the local Express orchestrator (port 8787, proxied by Vite).
// LOCAL-ONLY: every URL here is same-origin relative ('/api', '/exports').
// No absolute/external hosts — the egress guard scans this tree.

import type {
  ActionHandlers, AppConfig, Board, Doctor, JdDetail, JdStage, JobDetail, MarketProfile,
  MarketSummary, Preferences, ProfilesState, RubricInfo, ScoreDoc, WorkspaceTree, DiffEntry, SseDone,
} from './types';

class ApiError extends Error {
  constructor(msg: string, public status?: number, public fallback?: string) { super(msg); }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { // egress-ok: relative path → Vite proxy → localhost:8787 server only
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try { const b = await res.json(); if (b?.message) msg = b.message; } catch { /* ignore */ }
    throw new ApiError(msg, res.status);
  }
  return res.json() as Promise<T>;
}

// ── reads ──
export const getDoctor = () => json<Doctor>('/api/doctor');
export const getTree = () => json<WorkspaceTree>('/api/workspace/tree');
export const getRubrics = () => json<{ rubrics: RubricInfo[] }>('/api/rubrics');

// ── people/profiles ──
export const getProfiles = () => json<ProfilesState>('/api/profiles');
export const createProfileApi = (name: string) =>
  json<ProfilesState & { created: { id: string } }>('/api/profiles', { method: 'POST', body: JSON.stringify({ name }) });
export const switchProfile = (id: string) =>
  json<ProfilesState>('/api/profiles/active', { method: 'POST', body: JSON.stringify({ id }) });
export const renameProfileApi = (id: string, name: string) =>
  json<ProfilesState>(`/api/profiles/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteProfileApi = (id: string) =>
  json<ProfilesState>(`/api/profiles/${id}`, { method: 'DELETE' });
export const getConfig = () => json<AppConfig>('/api/config');
export const getMarketProfiles = () => json<{ profiles: MarketSummary[] }>('/api/market');
export const getMarketProfile = (roleId: string) => json<MarketProfile>(`/api/market/${roleId}`);
export const saveBoards = (boards: Board[]) =>
  json<{ ok: true; boards: Board[] }>('/api/config/boards', {
    method: 'PUT', body: JSON.stringify({ boards }),
  });
export const savePreferences = (patch: Partial<Preferences>) =>
  json<{ ok: true; preferences: Preferences }>('/api/config/preferences', {
    method: 'PUT', body: JSON.stringify(patch),
  });
export const getFile = (path: string) =>
  json<{ raw: string }>(`/api/workspace/file?path=${encodeURIComponent(path)}`);
export const getScore = (version: number) =>
  json<ScoreDoc>(`/api/workspace/score/${version}`);
export const getResume = (version: number) =>
  json<{ version: number; raw: string }>(`/api/workspace/resume/${version}`);
export const saveResume = (version: number, raw: string) =>
  json<{ ok: true; version: number }>(`/api/workspace/resume/${version}`, {
    method: 'PUT', body: JSON.stringify({ raw }),
  });
export const getDiff = (version: number) =>
  json<{ summary?: string; entries: DiffEntry[] }>(`/api/workspace/diff/${version}`)
    // tolerate a bare-array response shape too
    .catch(async () => {
      const arr = await json<DiffEntry[]>(`/api/workspace/diff/${version}`);
      return { summary: undefined, entries: arr };
    });
export const getJd = (slug: string) => json<JdDetail>(`/api/workspace/jd/${slug}`);
export const getJob = (id: string) => json<JobDetail>(`/api/workspace/job/${id}`);

// ── non-AI write ──
export const setJdStage = (slug: string, stage: JdStage) =>
  json<JdDetail | { ok: true }>(`/api/workspace/jd/${slug}/status`, {
    method: 'PATCH', body: JSON.stringify({ stage }),
  });

// ── SSE action runner ──────────────────────────────────────────────
// Pattern (API.md): POST starts action → { runId }; open EventSource on
// /api/actions/stream/:runId for progress|token|done|error.
// Returns a cancel() that closes the stream.

export interface RunHandle { cancel: () => void; }

function streamRun(runId: string, h: ActionHandlers): RunHandle {
  const es = new EventSource(`/api/actions/stream/${runId}`); // egress-ok: relative path → local server SSE only
  const close = () => es.close();

  es.addEventListener('progress', (e) => {
    try { h.onProgress?.(JSON.parse((e as MessageEvent).data)); } catch { /* skip */ }
  });
  es.addEventListener('token', (e) => {
    try { h.onToken?.(JSON.parse((e as MessageEvent).data)); } catch { /* skip */ }
  });
  es.addEventListener('done', (e) => {
    try { h.onDone?.(JSON.parse((e as MessageEvent).data) as SseDone); } catch { h.onDone?.({}); }
    close();
  });
  es.addEventListener('error', (e) => {
    // Distinguish an app-level `error` event (has JSON w/ fallback) from a
    // transport drop (no data). Only surface a fallback when the server sent one.
    const data = (e as MessageEvent).data;
    if (data) {
      try { h.onError?.(JSON.parse(data)); }
      catch { h.onError?.({ message: 'Action failed', fallback: '' }); }
      close();
    } else if (es.readyState === EventSource.CLOSED) {
      h.onError?.({ message: 'Connection to the local server was lost.', fallback: '' });
    }
  });
  return { cancel: close };
}

// generic: POST body → {runId} → stream
async function postAction(
  path: string, body: unknown, h: ActionHandlers,
): Promise<RunHandle> {
  try {
    const { runId } = await json<{ runId: string }>(path, {
      method: 'POST', body: JSON.stringify(body),
    });
    return streamRun(runId, h);
  } catch (err) {
    const e = err as ApiError;
    h.onError?.({ message: e.message, fallback: e.fallback ?? '' });
    return { cancel: () => {} };
  }
}

// A scoring target: either a role-profile rubric id, or a specific JD (pasted
// text / URL). Passing a JD wins over rubricId server-side.
export interface ScoreTarget { rubricId?: string; jdText?: string; jdUrl?: string; }

export const actions = {
  // upload is multipart, not JSON — handled separately below
  score: (resumeVersion: number, target: ScoreTarget, h: ActionHandlers) =>
    postAction('/api/actions/score', { resumeVersion, ...target }, h),
  rewrite: (baseVersion: number, h: ActionHandlers) =>
    postAction('/api/actions/rewrite', { baseVersion }, h),
  compileJd: (input: { text?: string; url?: string; slug?: string }, h: ActionHandlers) =>
    postAction('/api/actions/compile-jd', input, h),
  tailor: (slug: string, baseVersion: number, h: ActionHandlers) =>
    postAction('/api/actions/tailor', { slug, baseVersion }, h),
  coverNote: (slug: string, h: ActionHandlers) =>
    postAction('/api/actions/cover-note', { slug }, h),
  screening: (slug: string, h: ActionHandlers) =>
    postAction('/api/actions/screening', { slug }, h),
  export: (
    input: { resumeVersion: number; slug?: string; template?: string }, h: ActionHandlers,
  ) => postAction('/api/actions/export', input, h),
  searchJobs: (
    input: { keywords: string[]; locations: string[]; limit?: number; boards?: Board[] }, h: ActionHandlers,
  ) => postAction('/api/actions/search-jobs', input, h),
  fit: (jobId: string, h: ActionHandlers) =>
    postAction('/api/actions/fit', { jobId }, h),
  pursue: (jobId: string, h: ActionHandlers) =>
    postAction('/api/actions/pursue', { jobId }, h),
  applyPrep: (slug: string, h: ActionHandlers) =>
    postAction('/api/actions/apply-prep', { slug }, h),
  mineJds: (
    input: { roleId: string; roleLabel: string; keywords: string[]; locations?: string[]; limit?: number },
    h: ActionHandlers,
  ) => postAction('/api/actions/mine-jds', input, h),
};

// upload: multipart form-data → {runId} → stream
export async function uploadResume(file: File, h: ActionHandlers): Promise<RunHandle> {
  try {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/actions/upload', { method: 'POST', body: fd }); // egress-ok: relative path → local server only
    if (!res.ok) throw new ApiError(`${res.status} ${res.statusText}`, res.status);
    const { runId } = (await res.json()) as { runId: string };
    return streamRun(runId, h);
  } catch (err) {
    const e = err as ApiError;
    h.onError?.({ message: e.message, fallback: 'Run: npm run action upload -- <file>' });
    return { cancel: () => {} };
  }
}

// deep-dive is synchronous multi-turn (returns question directly, not SSE).
export const deepDive = {
  start: (resumeVersion: number) =>
    json<{ sessionId: string; firstQuestion: string }>(
      '/api/actions/deep-dive/start', { method: 'POST', body: JSON.stringify({ resumeVersion }) },
    ),
  answer: (sessionId: string, answer: string) =>
    json<{ nextQuestion?: string; done?: boolean; appendedTo?: string }>(
      '/api/actions/deep-dive/answer', { method: 'POST', body: JSON.stringify({ sessionId, answer }) },
    ),
};

// refine-resume: conversational editor. Each turn returns the assistant reply +
// the live resume markdown + remaining [[ASK]] count.
export interface RefineTurn { reply: string; resume: string; asks: number; done: boolean; }
export const refine = {
  start: (resumeVersion: number) =>
    json<RefineTurn & { sessionId: string }>(
      '/api/actions/refine/start', { method: 'POST', body: JSON.stringify({ resumeVersion }) },
    ),
  message: (sessionId: string, message: string) =>
    json<RefineTurn>(
      '/api/actions/refine/message', { method: 'POST', body: JSON.stringify({ sessionId, message }) },
    ),
  undo: (sessionId: string) =>
    json<{ resume: string; asks: number }>(
      '/api/actions/refine/undo', { method: 'POST', body: JSON.stringify({ sessionId }) },
    ),
};

export { ApiError };
