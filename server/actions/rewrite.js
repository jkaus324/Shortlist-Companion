// rewrite.js — the `rewrite` action.
//
// Reads profile.md + the base resume, produces a NEW resumes/v{N+1}/ (resume.md,
// meta.yaml, changes.md). Never mutates the base (the model is instructed; the
// server also computes newVersion so it can report it and verify the write).

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock } from './common.js';
import { nextResumeVersion, existsSafe } from '../lib/workspace.js';

/** @param {object} o { runId, baseVersion } */
export async function runRewrite({ runId, baseVersion = 0 }) {
  const base = Number(baseVersion) || 0;
  try {
    const newVersion = nextResumeVersion();
    sse.progress(runId, `Rewriting resume v${base} → v${newVersion}…`);

    const ctx = contextBlock([
      `- BASE version to rewrite from: v${base} (\`workspace/resumes/v${base}/resume.md\`). NEVER modify it.`,
      `- Create the NEW version at \`workspace/resumes/v${newVersion}/\` with resume.md, meta.yaml, changes.md.`,
      `- meta.yaml: { version: ${newVersion}, parent: ${base}, reason: "post-deep-dive", created: <now ISO> }.`,
      '- Pull facts only from `workspace/profile.md` and the base resume; use `[[ASK: …]]` for anything missing.',
      '- Use the latest score `workspace/scores/*.md` top_fixes to prioritize.',
    ]);

    await runClaude({
      promptFile: 'prompts/rewrite.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    sse.progress(runId, 'Verifying the new version…');
    const wrote = [];
    for (const f of ['resume.md', 'meta.yaml', 'changes.md']) {
      const rel = `resumes/v${newVersion}/${f}`;
      if (existsSafe(rel)) wrote.push(rel);
    }
    if (!existsSafe(`resumes/v${newVersion}/resume.md`)) {
      throw new Error(`rewrite did not produce resumes/v${newVersion}/resume.md`);
    }

    sse.done(runId, { wrote, result: { newVersion, parent: base } });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK.rewrite);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot rewrite.';
    return `Rewrite failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'rewrite action failed';
}
