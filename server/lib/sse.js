// sse.js — the SSE run registry.
//
// Actions are asynchronous: a POST kicks one off and returns a { runId }; the
// client then opens `GET /api/actions/stream/:runId` to receive Server-Sent
// Events (progress / token / done / error) until the run completes. This module
// is the in-memory glue between the two halves.
//
// Design notes:
//   * A run buffers every event it emits BEFORE a client attaches. This closes
//     the race where the POST finishes (or errors) faster than the browser can
//     open the EventSource — the SSE handler replays the buffer on connect.
//   * Exactly one terminal event (`done` or `error`) is allowed per run; after
//     it fires the run is marked finished, the response is closed, and the run
//     is scheduled for GC so the Map doesn't grow unbounded.
//   * Every `error` event MUST carry a `fallback` string (the terminal command
//     that does the same thing). The server layer supplies it; this registry
//     just transports it faithfully.
//
// No network, no external deps — pure in-process EventEmitter-style bookkeeping.

import { randomUUID } from 'node:crypto';

/** How long to keep a finished run around so a late client can still replay it. */
const FINISHED_TTL_MS = 60_000;

/** runId -> Run */
const runs = new Map();

/**
 * A single action run. Holds a buffer of events plus the currently-attached
 * SSE response (if any). Events are pushed via emit(); the SSE handler drains
 * the buffer then receives live events.
 */
class Run {
  constructor(id) {
    this.id = id;
    this.buffer = []; // [{event, data}]
    this.res = null; // attached express response, or null
    this.finished = false;
    this.terminal = null; // the done|error payload, once known
    this._gcTimer = null;
  }

  /** Serialize + send one SSE frame to the attached response (if writable). */
  _write(event, data) {
    if (!this.res || this.res.writableEnded) return;
    try {
      this.res.write(`event: ${event}\n`);
      // data may be any JSON-serializable value; SSE requires each data line
      // prefixed with "data: ". We keep it to a single JSON line.
      this.res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch {
      /* client went away mid-write; ignore */
    }
  }

  /** Emit an event: buffer it, forward to a live client, handle terminals. */
  emit(event, data) {
    if (this.finished) return; // never emit past a terminal
    const isTerminal = event === 'done' || event === 'error';
    this.buffer.push({ event, data });
    this._write(event, data);

    if (isTerminal) {
      this.finished = true;
      this.terminal = { event, data };
      // Close the live stream (client sees the terminal event first).
      if (this.res && !this.res.writableEnded) {
        try {
          this.res.end();
        } catch {
          /* ignore */
        }
      }
      this._scheduleGc();
    }
  }

  /** Attach an SSE response: replay the buffer, then stream live. */
  attach(res) {
    this.res = res;
    // Replay everything emitted so far (covers the POST-finished-first race).
    for (const { event, data } of this.buffer) {
      this._write(event, data);
    }
    // If the run already finished, close immediately after replay.
    if (this.finished && !res.writableEnded) {
      try {
        res.end();
      } catch {
        /* ignore */
      }
    }
  }

  _scheduleGc() {
    if (this._gcTimer) clearTimeout(this._gcTimer);
    this._gcTimer = setTimeout(() => runs.delete(this.id), FINISHED_TTL_MS);
    // Don't keep the process alive just for GC.
    if (typeof this._gcTimer.unref === 'function') this._gcTimer.unref();
  }
}

/** Create a new run and return its id. */
export function createRun() {
  const id = randomUUID();
  runs.set(id, new Run(id));
  return id;
}

/** Look up a run by id (or undefined). */
export function getRun(id) {
  return runs.get(id);
}

/** Emit an event onto a run. Safe no-op if the run is unknown/finished. */
export function emit(runId, event, data) {
  const run = runs.get(runId);
  if (run) run.emit(event, data);
}

// Convenience emitters used across actions -----------------------------------

export const progress = (runId, message, extra = {}) =>
  emit(runId, 'progress', { message, ...extra });

export const token = (runId, text) => emit(runId, 'token', { text });

export const done = (runId, payload = {}) => emit(runId, 'done', payload);

/**
 * Emit a terminal error. `fallback` is REQUIRED by the API contract — it is the
 * terminal command that performs the same action. If a caller forgets it we
 * still emit something actionable rather than an empty string.
 */
export const fail = (runId, message, fallback) =>
  emit(runId, 'error', {
    message: String(message || 'action failed'),
    fallback: fallback || 'See AGENTS.md for the terminal-fallback command.',
  });

/**
 * Attach an express response as this run's SSE sink. Writes the SSE headers,
 * replays buffered events, and wires up disconnect handling. Returns true if a
 * run existed, false otherwise (caller should 404).
 */
export function attach(runId, req, res) {
  const run = runs.get(runId);
  if (!run) return false;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Disable proxy buffering (harmless locally, helps if fronted).
    'X-Accel-Buffering': 'no',
  });
  // Kick the stream open immediately so the browser fires `onopen`.
  res.write(': connected\n\n');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  run.attach(res);

  // Keep-alive comment ping so intermediaries don't time out a quiet stream.
  const ping = setInterval(() => {
    if (res.writableEnded) return;
    try {
      res.write(': ping\n\n');
    } catch {
      /* ignore */
    }
  }, 15_000);
  if (typeof ping.unref === 'function') ping.unref();

  req.on('close', () => {
    clearInterval(ping);
    if (run.res === res) run.res = null;
  });

  return true;
}
