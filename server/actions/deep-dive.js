// deep-dive.js — the multi-turn `deep-dive` action.
//
// Unlike the other actions this is NOT SSE-streamed run-by-run; it's a synchronous
// request/response pair per turn (API.md):
//   POST /api/actions/deep-dive/start  { resumeVersion } -> { sessionId, firstQuestion }
//   POST /api/actions/deep-dive/answer { sessionId, answer } -> { nextQuestion | done, appendedTo }
//
// The server holds the claude session id (createSession pre-seeds a uuid; the
// first turn creates it with --session-id, later turns --resume it). The model
// appends each answer to profile.md itself and emits ONE question per turn, or a
// <<DEEP_DIVE_DONE>> marker when finished (see prompts/deep-dive.md).

import { runClaude, ClaudeError, createSession, getSession, updateSession, endSession } from '../lib/claude.js';
import { contextBlock } from './common.js';

const DONE_MARKER = '<<DEEP_DIVE_DONE>>';

/** Strip the done marker + any trailing whitespace, returning {text, done}. */
function splitDone(text) {
  const idx = text.indexOf(DONE_MARKER);
  if (idx < 0) return { text: text.trim(), done: false };
  return { text: text.slice(0, idx).trim(), done: true };
}

/**
 * Start a deep-dive. Returns { sessionId, firstQuestion }.
 * @throws {ClaudeError}
 */
export async function startDeepDive({ resumeVersion = 0 }) {
  const N = Number(resumeVersion) || 0;
  const { sessionId, claudeSessionId } = createSession({ resumeVersion: N });

  const ctx = contextBlock([
    '- This is the DEEP-DIVE START turn.',
    `- The latest score is \`workspace/scores/v${N}.md\` (read its weak dimensions + ask_placeholders).`,
    '- Read `workspace/profile.md` (create it if missing) so you do not re-ask.',
    `- The base resume is \`workspace/resumes/v0/resume.md\`.`,
    '- Output ONLY the first single question — no preamble, no list.',
  ]);

  try {
    const { text, sessionId: reported } = await runClaude({
      promptFile: 'prompts/deep-dive.md',
      extraInput: ctx,
      sessionId: claudeSessionId,
    });
    updateSession(sessionId, { claudeSessionId: reported || claudeSessionId });
    const { text: q } = splitDone(text);
    return { sessionId, firstQuestion: q || 'Tell me about the project you were most hands-on with — what did you build?' };
  } catch (err) {
    endSession(sessionId);
    throw err;
  }
}

/**
 * Continue a deep-dive with the user's answer. Resumes the claude session,
 * which appends the answer to profile.md and returns the next question or done.
 * Returns { nextQuestion, done, appendedTo }.
 * @throws {ClaudeError|Error}
 */
export async function answerDeepDive({ sessionId, answer }) {
  const sess = getSession(sessionId);
  if (!sess) {
    const e = new Error('unknown or expired deep-dive session — start a new deep-dive');
    e.code = 'NO_SESSION';
    throw e;
  }
  const N = sess.resumeVersion ?? 0;

  const ctx = contextBlock([
    '- This is a DEEP-DIVE ANSWER turn.',
    `- The user's answer to your previous question is below.`,
    '- FIRST append it to `workspace/profile.md` as a durable, self-contained fact (never a transcript, never upgraded).',
    '- THEN output ONLY the next single question — or, if the deep-dive is complete, a brief closing line followed by `<<DEEP_DIVE_DONE>>`.',
    '',
    '### User answer',
    String(answer ?? '').trim() || '(the user left this blank)',
  ]);

  const { text, sessionId: reported } = await runClaude({
    promptFile: 'prompts/deep-dive.md',
    extraInput: ctx,
    resume: sess.claudeSessionId,
  });
  updateSession(sessionId, { claudeSessionId: reported || sess.claudeSessionId, turns: (sess.turns || 0) + 1 });

  const { text: out, done } = splitDone(text);
  if (done) {
    endSession(sessionId);
    return { done: true, closing: out, appendedTo: 'profile.md' };
  }
  return {
    done: false,
    nextQuestion: out || 'What else were you responsible for that isn’t on the resume yet?',
    appendedTo: 'profile.md',
  };
}

export { ClaudeError };
