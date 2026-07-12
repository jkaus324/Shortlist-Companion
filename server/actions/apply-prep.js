// apply-prep.js — the `apply-prep` action: assemble a submit-ready packet.
//
// The final stage of the pipeline in the "prep + one-click, human submits"
// model: gather the tailored resume + cover note + screening answers for a
// pursued JD into jds/<slug>/application.md, with a readiness checklist, the
// [[ASK]] fields the human must fill, and the submit steps. It NEVER submits.

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock } from './common.js';
import { existsSafe } from '../lib/workspace.js';

/** @param {object} o { runId, slug } */
export async function runApplyPrep({ runId, slug }) {
  try {
    if (!slug) throw new Error('apply-prep requires a JD slug');
    if (!existsSafe(`jds/${slug}/jd.md`)) {
      throw new Error(`no JD at jds/${slug}/jd.md — pursue this job first`);
    }

    // Note which pieces exist so the packet can flag the gaps honestly.
    const has = {
      analysis: existsSafe(`jds/${slug}/analysis.md`),
      coverNote: existsSafe(`jds/${slug}/cover-note.md`),
      screening: existsSafe(`jds/${slug}/screening-answers.md`),
    };

    sse.progress(runId, `Assembling the application packet for ${slug}…`);
    const ctx = contextBlock([
      `- JD slug: \`${slug}\` → all files under \`workspace/jds/${slug}/\`.`,
      `- Pieces present: analysis=${has.analysis}, cover-note=${has.coverNote}, screening=${has.screening}. Flag any missing piece and name the action to produce it — never fabricate it.`,
      `- Resolve the tailored resume from \`workspace/jds/${slug}/status.yaml\` (\`tailored_resume\`), else the latest \`workspace/resumes/v{N}\`.`,
      `- Write \`workspace/jds/${slug}/application.md\` per the packet template. Every field only the candidate can answer ⇒ \`[[ASK: …]]\`.`,
      '- Do NOT submit anything. The packet ends at a human review-and-submit gate.',
    ]);

    await runClaude({
      promptFile: 'prompts/apply-prep.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    const rel = `jds/${slug}/application.md`;
    if (!existsSafe(rel)) throw new Error(`apply-prep did not produce ${rel}`);

    sse.done(runId, { wrote: [rel], result: { slug, has } });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK['apply-prep']);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot assemble the packet.';
    return `apply-prep failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'apply-prep action failed';
}
