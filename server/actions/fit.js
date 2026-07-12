// fit.js — the `fit` action (rank a discovered job against the candidate).
//
// For one discovered job: (1) ensure we have the full JD text at jobs/<id>/jd.md
// (fetch it via the SSRF-guarded fetch-jd child if we only have the URL), then
// (2) run prompts/fit.md to produce jobs/<id>/fit.md, (3) re-validate the fit
// machine block, and (4) write the trusted fit_score + recommend back onto the
// job's entry in jobs/index.yaml so the dashboard can rank the list.

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { fetchJd } from './compile-jd.js';
import { FALLBACK, contextBlock, yamlDump } from './common.js';
import {
  existsSafe,
  readFileSafe,
  writeFileSafe,
  parseMachineBlock,
  readJobsIndex,
} from '../lib/workspace.js';
import { validateFit } from '../lib/validate.js';

/** @param {object} o { runId, jobId } */
export async function runFit({ runId, jobId }) {
  try {
    if (!jobId) throw new Error('fit requires a jobId');
    const index = readJobsIndex();
    const job = (index.jobs || []).find((j) => j.id === jobId);
    if (!job) throw new Error(`no discovered job "${jobId}" — run a search first`);

    // 1) Ensure jobs/<id>/jd.md exists (fetch from the job URL if needed).
    const jdRel = `jobs/${jobId}/jd.md`;
    if (!existsSafe(jdRel)) {
      sse.progress(runId, `Fetching the full posting for ${job.company || ''} ${job.title}…`);
      try {
        const jdText = await fetchJd(job.url);
        const header = `# ${job.title}\n\n> ${job.company || ''} · ${job.location || ''} · [source](${job.url})\n\n`;
        writeFileSafe(jdRel, header + jdText + '\n');
      } catch (err) {
        // A dead/blocked JD URL is a soft failure — record it so the user can
        // still pursue manually, but we can't score fit without the text.
        sse.fail(
          runId,
          `Couldn't fetch this posting (${err.message}). Open it directly: ${job.url}`,
          FALLBACK.fit,
        );
        return;
      }
    }

    // 2) Run the fit assessment.
    sse.progress(runId, 'Assessing fit against your profile…');
    const ctx = contextBlock([
      `- Job id: \`${jobId}\`. Posting: \`workspace/jobs/${jobId}/jd.md\`.`,
      '- Ground truth: `workspace/profile.md` (if present) + the latest `workspace/resumes/v{N}/resume.md`.',
      `- Write the verdict to \`workspace/jobs/${jobId}/fit.md\` (human text + one \`\`\`yaml machine block, kind: fit, job_id: ${jobId}).`,
      '- Honest only. Never upgrade a partial to met. A hard blocker ⇒ recommend: skip.',
    ]);

    await runClaude({
      promptFile: 'prompts/fit.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    // 3) Validate the fit block.
    sse.progress(runId, 'Validating fit…');
    const fitRel = `jobs/${jobId}/fit.md`;
    if (!existsSafe(fitRel)) throw new Error(`fit did not produce ${fitRel}`);

    const raw = readFileSafe(fitRel);
    const machine = parseMachineBlock(raw);
    let fitScore = null;
    let recommend = null;
    let validation = [];
    if (machine) {
      const v = validateFit(machine);
      const fx = v && v.fixed ? v.fixed : machine;
      fitScore = typeof fx.fit_score === 'number' ? fx.fit_score : null;
      recommend = fx.recommend ?? null;
      validation = (v && v.errors) || [];
    } else {
      validation = ['no fit machine block (likely Blocked — JD text missing)'];
    }

    // 4) Write the trusted score back onto the index entry.
    if (fitScore != null) {
      const doc = readJobsIndex();
      const entry = (doc.jobs || []).find((j) => j.id === jobId);
      if (entry) {
        entry.fit_score = fitScore;
        entry.recommend = recommend;
        writeFileSafe('jobs/index.yaml', yamlDump(doc));
      }
    }

    sse.done(runId, {
      wrote: [fitRel, 'jobs/index.yaml'],
      result: { jobId, fitScore, recommend, validation },
    });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK.fit);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot assess fit.';
    return `Fit assessment failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'fit action failed';
}
