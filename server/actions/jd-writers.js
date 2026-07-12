// jd-writers.js — the simple single-file JD actions: cover-note and screening.
//
// Both read the JD + profile/resume and write ONE Markdown file into the JD
// folder (no machine block). Same skeleton, so they share one runner.

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock } from './common.js';
import { existsSafe } from '../lib/workspace.js';

const SPECS = {
  'cover-note': {
    promptFile: 'prompts/cover-note.md',
    outFile: 'cover-note.md',
    label: 'cover note',
    extra: (slug) => [
      `- JD: \`workspace/jds/${slug}/jd.md\`; analysis (if present): \`workspace/jds/${slug}/analysis.md\`.`,
      `- Write \`workspace/jds/${slug}/cover-note.md\` — ~150–220 words, no machine block, no \`[[ASK]]\` placeholders.`,
    ],
  },
  screening: {
    promptFile: 'prompts/screening.md',
    outFile: 'screening-answers.md',
    label: 'screening answers',
    extra: (slug) => [
      `- JD: \`workspace/jds/${slug}/jd.md\`; use \`workspace/profile.md\` + resume for facts.`,
      `- Write \`workspace/jds/${slug}/screening-answers.md\` — one \`##\` per question; \`[[ASK: …]]\` for personal unknowns.`,
    ],
  },
};

/**
 * @param {'cover-note'|'screening'} action
 * @param {object} o { runId, slug }
 */
export async function runJdWriter(action, { runId, slug }) {
  const spec = SPECS[action];
  try {
    if (!spec) throw new Error(`unknown JD action: ${action}`);
    if (!slug) throw new Error(`${action} requires a JD slug`);
    if (!existsSafe(`jds/${slug}/jd.md`)) {
      throw new Error(`no JD at jds/${slug}/jd.md — run compile-jd first`);
    }

    sse.progress(runId, `Writing the ${spec.label} for ${slug}…`);
    const ctx = contextBlock(spec.extra(slug));

    await runClaude({
      promptFile: spec.promptFile,
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    const rel = `jds/${slug}/${spec.outFile}`;
    if (!existsSafe(rel)) throw new Error(`${action} did not produce ${rel}`);

    sse.done(runId, { wrote: [rel], result: { slug } });
  } catch (err) {
    sse.fail(runId, describe(err, spec ? spec.label : action), FALLBACK[action] || 'Run this action in your terminal.');
  }
}

function describe(err, label) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return `Claude CLI not found — cannot write the ${label}.`;
    return `Writing the ${label} failed: ${err.message}`;
  }
  return err && err.message ? err.message : `${label} action failed`;
}
