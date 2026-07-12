// refine-resume.js — the multi-turn conversational resume editor.
//
// Like deep-dive, this is synchronous request/response per turn (not SSE):
//   POST /api/actions/refine/start  { resumeVersion } -> { sessionId, reply, resume, asks, done }
//   POST /api/actions/refine/message { sessionId, message } -> { reply, resume, asks, done }
//   POST /api/actions/refine/undo   { sessionId } -> { resume, asks } (restore the session snapshot)
//
// The model edits workspace/resumes/v{N}/resume.md IN PLACE (the chosen
// versioning model — no new version per turn). Before the first edit we snapshot
// the file so the whole session is undoable. Each turn we return the fresh
// resume text + [[ASK]] count so the UI re-renders live beside the chat.

import {
  runClaude, ClaudeError, createSession, getSession, updateSession, endSession,
} from '../lib/claude.js';
import { contextBlock } from './common.js';
import { readFileSafe, writeFileSafe, existsSafe } from '../lib/workspace.js';

const DONE_MARKER = '<<REFINE_DONE>>';

function splitDone(text) {
  const idx = text.indexOf(DONE_MARKER);
  if (idx < 0) return { reply: text.trim(), done: false };
  return { reply: text.slice(0, idx).trim(), done: true };
}

function countAsks(md) {
  const m = (md || '').match(/\[\[ASK:/gi);
  return m ? m.length : 0;
}

/** Read the current resume markdown for a version, or '' if absent. */
function readResume(N) {
  const rel = `resumes/v${N}/resume.md`;
  return existsSafe(rel) ? readFileSafe(rel) : '';
}

/**
 * Start a refine session. Snapshots the resume for undo, asks the model to
 * orient + pose the first gap (no edit on the start turn).
 * @throws {ClaudeError|Error}
 */
export async function startRefine({ resumeVersion = 0 }) {
  const N = Number(resumeVersion) || 0;
  const rel = `resumes/v${N}/resume.md`;
  if (!existsSafe(rel)) {
    const e = new Error(`no resume at ${rel}`);
    e.code = 'NO_RESUME';
    throw e;
  }
  const snapshot = readFileSafe(rel); // for session-level undo
  const { sessionId, claudeSessionId } = createSession({ resumeVersion: N, snapshot });

  const ctx = contextBlock([
    '- This is the REFINE START turn.',
    `- Edit ONLY \`workspace/resumes/v${N}/resume.md\` in place (never a new version/file).`,
    '- Read it now; count the [[ASK]] placeholders and note the weakest lines.',
    '- Do NOT edit on this turn. Reply with a brief friendly orientation + the first, highest-impact question.',
    '- Follow prompts/refine-resume.md exactly, including the anti-fabrication rules.',
  ]);

  try {
    const { text, sessionId: reported } = await runClaude({
      promptFile: 'prompts/refine-resume.md',
      extraInput: ctx,
      sessionId: claudeSessionId,
    });
    updateSession(sessionId, { claudeSessionId: reported || claudeSessionId });
    const { reply, done } = splitDone(text);
    const resume = readResume(N);
    return {
      sessionId,
      reply: reply || 'I read through your resume. Want to start filling the gaps, or tell me a change you have in mind?',
      resume,
      asks: countAsks(resume),
      done,
    };
  } catch (err) {
    endSession(sessionId);
    throw err;
  }
}

/**
 * One conversational turn. The model reads + edits resume.md, then replies.
 * Returns { reply, resume, asks, done }.
 * @throws {ClaudeError|Error}
 */
export async function messageRefine({ sessionId, message }) {
  const sess = getSession(sessionId);
  if (!sess) {
    const e = new Error('unknown or expired refine session — start again');
    e.code = 'NO_SESSION';
    throw e;
  }
  const N = sess.resumeVersion ?? 0;

  const ctx = contextBlock([
    '- This is a REFINE MESSAGE turn.',
    `- Edit ONLY \`workspace/resumes/v${N}/resume.md\` in place. Read it first (it is the live truth).`,
    '- Interpret the user message below: a fact, a "don\'t have it/skip", or a free-form request.',
    '- Apply the edit(s) honoring anti-fabrication (never invent; rewrite-without on missing facts).',
    '- Then reply per prompts/refine-resume.md, ending with the done marker only if no [[ASK]] remain and nothing is pending.',
    '',
    '### User message',
    String(message ?? '').trim() || '(the user sent an empty message — gently re-ask your last question)',
  ]);

  const { text, sessionId: reported } = await runClaude({
    promptFile: 'prompts/refine-resume.md',
    extraInput: ctx,
    resume: sess.claudeSessionId,
  });
  updateSession(sessionId, {
    claudeSessionId: reported || sess.claudeSessionId,
    turns: (sess.turns || 0) + 1,
  });

  const { reply, done } = splitDone(text);
  const resume = readResume(N);
  return {
    reply: reply || 'Done — what else would you like to change?',
    resume,
    asks: countAsks(resume),
    done,
  };
}

/**
 * Undo the whole session: restore the resume to the snapshot taken at start.
 * Keeps the session alive so the user can keep chatting from the reset state.
 * @throws {Error}
 */
export function undoRefine({ sessionId }) {
  const sess = getSession(sessionId);
  if (!sess) {
    const e = new Error('unknown or expired refine session');
    e.code = 'NO_SESSION';
    throw e;
  }
  const N = sess.resumeVersion ?? 0;
  if (typeof sess.snapshot === 'string') {
    writeFileSafe(`resumes/v${N}/resume.md`, sess.snapshot);
  }
  const resume = readResume(N);
  return { resume, asks: countAsks(resume) };
}

export { ClaudeError };
