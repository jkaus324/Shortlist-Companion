// claude.js — the `claude -p` orchestration helper + deep-dive session plumbing.
//
// This is the thin bridge between the Express actions and the user's LOCAL
// Claude CLI. It never talks to the network itself — it spawns `claude` (the
// user's own AI; explicitly allowed by the privacy guard) and lets the model
// read/write the workspace files with its own tools.
//
// Contract with the CLI (verified against claude 2.x):
//   claude -p "<prompt>" \
//     --output-format stream-json --verbose --include-partial-messages \
//     --append-system-prompt "<CLAUDE.md contents>" \
//     --add-dir <repo root>            (so it can read prompts/ + write workspace/)
//     [--session-id <uuid> | --resume <id>]   (deep-dive multi-turn)
//
// stream-json emits one JSON object per line. We forward assistant text deltas
// as SSE `token` events, accumulate the final assistant text, and capture the
// session_id (for deep-dive resume). If `claude` is missing or exits non-zero
// we throw a ClaudeError so the action can emit the SSE `error` + fallback.
//
// INTEGRATION: the exact flag string below is the most likely thing to need a
// tweak across CLI versions. If a future `claude` renames a flag or changes the
// stream-json envelope, adjust CLAUDE_ARGS() and the line parser in one place.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
/** Repo root (server/lib -> ../../). The CLI is given this as an --add-dir. */
export const REPO_ROOT = resolve(__dirname, '..', '..');

/** The binary name. Overridable for tests / non-PATH installs. */
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';

/** A hard ceiling so a wedged model can't hang an action forever. */
const DEFAULT_TIMEOUT_MS = Number(process.env.CLAUDE_TIMEOUT_MS || 5 * 60_000);

export class ClaudeError extends Error {
  constructor(message, { code, stderr } = {}) {
    super(message);
    this.name = 'ClaudeError';
    this.code = code;
    this.stderr = stderr;
  }
}

/**
 * Build the argv for a claude invocation.
 * @param {object} o
 * @param {string} o.systemPrompt  contents to append as system prompt (CLAUDE.md)
 * @param {string} [o.sessionId]   fixed session id to CREATE (deep-dive start)
 * @param {string} [o.resume]      existing session id to RESUME (deep-dive answer)
 */
function CLAUDE_ARGS({ systemPrompt, sessionId, resume }) {
  // INTEGRATION: flag names/values verified against `claude -p --help` (2.1.x).
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose', // stream-json requires verbose
    '--include-partial-messages', // gives us incremental text deltas
    // Let the model actually read prompts/rubrics and write workspace files.
    // Local, sandboxed, no network beyond the user's own claude — the whole
    // product is designed around this. If a host wants tighter scoping, swap
    // for an explicit --allowedTools allowlist (Read Write Edit Glob Grep).
    '--dangerously-skip-permissions',
    '--add-dir', REPO_ROOT,
  ];
  if (systemPrompt && systemPrompt.trim()) {
    args.push('--append-system-prompt', systemPrompt);
  }
  if (resume) {
    args.push('--resume', resume);
  } else if (sessionId) {
    args.push('--session-id', sessionId);
  }
  return args;
}

/** Read a repo-root-relative file (prompt / CLAUDE.md); '' if missing. */
function readRepoFile(relPath) {
  const abs = resolve(REPO_ROOT, relPath);
  if (!existsSync(abs)) return '';
  try {
    return readFileSync(abs, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Pull assistant text out of one parsed stream-json line.
 * The CLI has used a few shapes across versions; we handle the common ones
 * defensively and return a string delta (possibly '').
 *   - {type:'assistant', message:{content:[{type:'text', text}]}}
 *   - {type:'content_block_delta', delta:{type:'text_delta', text}}
 *   - {type:'stream_event', event:{type:'content_block_delta', delta:{text}}}
 *   - {type:'text', text}
 */
function extractDelta(obj) {
  if (!obj || typeof obj !== 'object') return '';
  // Partial-message stream events.
  const ev = obj.event || obj;
  if (ev && ev.type === 'content_block_delta') {
    const d = ev.delta || {};
    if (typeof d.text === 'string') return d.text;
    if (typeof d.partial_json === 'string') return ''; // tool args, not prose
  }
  if (obj.type === 'text' && typeof obj.text === 'string') return obj.text;
  // Full assistant message (fallback when partials are absent): return its text
  // blocks. Callers dedupe via the accumulation strategy below.
  if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
    return obj.message.content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('');
  }
  return '';
}

/** Pull the final result text from a terminal `result` line, if present. */
function extractResult(obj) {
  if (obj && obj.type === 'result') {
    if (typeof obj.result === 'string') return obj.result;
    if (obj.result && typeof obj.result.text === 'string') return obj.result.text;
  }
  return null;
}

/** Pull a session id from any line that carries one. */
function extractSessionId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  return obj.session_id || obj.sessionId || (obj.message && obj.message.session_id) || null;
}

/**
 * Run one claude turn.
 *
 * @param {object} o
 * @param {string} o.promptFile         repo-relative prompt path, e.g. 'prompts/score.md'
 * @param {string} [o.systemPromptFile] repo-relative system prompt, default 'CLAUDE.md'
 * @param {string} [o.extraInput]       extra context appended after the prompt body
 * @param {function} [o.onToken]        (text) => void, called with each text delta
 * @param {function} [o.onProgress]     (message) => void
 * @param {string} [o.sessionId]        create a session with this fixed uuid
 * @param {string} [o.resume]           resume an existing session id
 * @param {number} [o.timeoutMs]
 * @returns {Promise<{text:string, sessionId:string|null}>}
 * @throws {ClaudeError} if claude is missing or exits non-zero.
 */
export function runClaude({
  promptFile,
  systemPromptFile = 'CLAUDE.md',
  extraInput = '',
  onToken,
  onProgress,
  sessionId,
  resume,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  return new Promise((resolvePromise, reject) => {
    const promptBody = promptFile ? readRepoFile(promptFile) : '';
    const systemPrompt = systemPromptFile ? readRepoFile(systemPromptFile) : '';

    // The full user prompt = the action spec + any injected context/paths.
    const fullPrompt = [promptBody, extraInput].filter((s) => s && s.trim()).join('\n\n---\n\n');

    const args = CLAUDE_ARGS({ systemPrompt, sessionId, resume });
    args.push(fullPrompt); // the prompt is the trailing positional arg

    let child;
    try {
      child = spawn(CLAUDE_BIN, args, {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch (err) {
      reject(new ClaudeError(`could not spawn "${CLAUDE_BIN}": ${err.message}`, { code: 'ENOENT' }));
      return;
    }

    let settled = false;
    let stdoutBuf = '';
    let stderr = '';
    let accumulated = '';
    let resultText = null;
    let capturedSession = resume || sessionId || null;
    let sawAssistantFull = false;

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(arg);
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(reject, new ClaudeError(`claude timed out after ${timeoutMs}ms`, { code: 'ETIMEDOUT', stderr }));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let obj;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        // Non-JSON line (rare: a stray log). Treat as raw progress, not prose.
        return;
      }

      const sid = extractSessionId(obj);
      if (sid) capturedSession = sid;

      if (obj.type === 'system' && obj.subtype === 'init') {
        onProgress?.('Thinking…');
        return;
      }

      // A full assistant message means partials weren't used — take it whole.
      if (obj.type === 'assistant') {
        sawAssistantFull = true;
        const whole = extractDelta(obj);
        if (whole) {
          accumulated = whole; // full message is authoritative for this turn
          onToken?.(whole);
        }
        return;
      }

      // Incremental deltas — only trust these if we haven't seen a full message.
      const delta = extractDelta(obj);
      if (delta && !sawAssistantFull) {
        accumulated += delta;
        onToken?.(delta);
      }

      const r = extractResult(obj);
      if (r != null) resultText = r;
    };

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx);
        stdoutBuf = stdoutBuf.slice(idx + 1);
        handleLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      // Most commonly ENOENT — claude not on PATH.
      finish(
        reject,
        new ClaudeError(
          err.code === 'ENOENT'
            ? `"${CLAUDE_BIN}" not found on PATH — is the Claude CLI installed?`
            : `claude process error: ${err.message}`,
          { code: err.code, stderr },
        ),
      );
    });

    child.on('close', (code) => {
      // Flush any trailing partial line.
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (code !== 0) {
        finish(
          reject,
          new ClaudeError(`claude exited with code ${code}`, { code, stderr: stderr.trim() }),
        );
        return;
      }
      const text = (resultText != null ? resultText : accumulated).trim();
      finish(resolvePromise, { text, sessionId: capturedSession });
    });
  });
}

// --- deep-dive session registry ---------------------------------------------
//
// The deep-dive is multi-turn: `start` creates a claude session (fixed uuid),
// `answer` resumes it. We hold the mapping our sessionId -> claude session id
// (they can be the same uuid when we pre-seed --session-id, but we keep the
// indirection so a resumed session id reported by the CLI is honored).

const sessions = new Map(); // ourId -> { claudeSessionId, resumeVersion, turns, createdAt }

/** Mint a new deep-dive session and return our opaque id + the uuid to seed. */
export function createSession(meta = {}) {
  const ourId = randomUUID();
  // Pre-seed a uuid so the FIRST turn can use --session-id and be resumable.
  const claudeSessionId = randomUUID();
  sessions.set(ourId, { claudeSessionId, turns: 0, createdAt: Date.now(), ...meta });
  return { sessionId: ourId, claudeSessionId };
}

export function getSession(ourId) {
  return sessions.get(ourId);
}

/** Update the stored claude session id (the CLI may report a canonical one). */
export function updateSession(ourId, patch) {
  const s = sessions.get(ourId);
  if (s) sessions.set(ourId, { ...s, ...patch });
  return sessions.get(ourId);
}

export function endSession(ourId) {
  sessions.delete(ourId);
}
