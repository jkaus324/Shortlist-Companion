// tailor.js — the `tailor` action.
//
// Produces jds/<slug>/analysis.md (gap analysis + machine block, re-validated)
// AND a new tailored resume version parented to the base. Also updates the JD's
// status.yaml tailored_resume pointer (the model does it; we verify).

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock, replaceMachineBlock } from './common.js';
import {
  nextResumeVersion,
  existsSafe,
  readFileSafe,
  writeFileSafe,
  parseMachineBlock,
} from '../lib/workspace.js';
import { validateAnalysis } from '../lib/validate.js';

/** @param {object} o { runId, slug, baseVersion } */
export async function runTailor({ runId, slug, baseVersion = 0 }) {
  const base = Number(baseVersion) || 0;
  try {
    if (!slug) throw new Error('tailor requires a JD slug');
    if (!existsSafe(`jds/${slug}/jd.md`)) {
      throw new Error(`no JD at jds/${slug}/jd.md — run compile-jd first`);
    }
    const newVersion = nextResumeVersion();
    sse.progress(runId, `Analyzing fit for ${slug} and tailoring v${base} → v${newVersion}…`);

    const ctx = contextBlock([
      `- JD slug: \`${slug}\` (\`workspace/jds/${slug}/jd.md\`).`,
      `- BASE resume: v${base} (\`workspace/resumes/v${base}/resume.md\`). NEVER modify it.`,
      `- Write \`workspace/jds/${slug}/analysis.md\` (gap analysis + one \`\`\`yaml machine block).`,
      `- Create the tailored version at \`workspace/resumes/v${newVersion}/\` (resume.md, meta.yaml, changes.md; parent: ${base}, reason: "tailored-for-${slug}").`,
      `- Update \`workspace/jds/${slug}/status.yaml\`: set tailored_resume: v${newVersion} and stamp dates.tailored.`,
      `- The machine block's tailored_resume_version MUST equal ${newVersion}.`,
      '- Facts only from profile.md / resume; `[[ASK: …]]` for anything missing.',
    ]);

    await runClaude({
      promptFile: 'prompts/tailor.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    sse.progress(runId, 'Validating analysis…');
    const wrote = [];
    let fitScore = null;
    let validation = [];

    const analysisRel = `jds/${slug}/analysis.md`;
    if (existsSafe(analysisRel)) {
      wrote.push(analysisRel);
      const raw = readFileSafe(analysisRel);
      const machine = parseMachineBlock(raw);
      if (machine) {
        const v = validateAnalysis(machine);
        const fixed = v && v.fixed ? v.fixed : machine;
        fitScore = fixed.fit_score ?? null;
        validation = (v && v.errors) || [];
        if (v && Array.isArray(v.errors) && v.errors.length > 0) {
          const rewritten = replaceMachineBlock(raw, fixed);
          if (rewritten !== raw) writeFileSafe(analysisRel, rewritten);
        }
      } else {
        validation = ['no analysis machine block (likely Blocked)'];
      }
    } else {
      throw new Error(`tailor did not produce ${analysisRel}`);
    }

    for (const f of ['resume.md', 'meta.yaml', 'changes.md']) {
      const rel = `resumes/v${newVersion}/${f}`;
      if (existsSafe(rel)) wrote.push(rel);
    }
    if (existsSafe(`jds/${slug}/status.yaml`)) wrote.push(`jds/${slug}/status.yaml`);

    sse.done(runId, {
      wrote,
      result: { slug, newVersion, parent: base, fitScore, validation },
    });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK.tailor);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot tailor.';
    return `Tailor failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'tailor action failed';
}
