// score.js — the `score` action.
//
// Reads resumes/v{N}/resume.md (or the raw upload the model parses itself),
// applies rubrics/sde-switcher.yaml via prompts/score.md, then re-validates the
// machine block (defense-in-depth clamping) before the file is trusted. The
// model writes scores/v{N}.md itself; the server re-reads it, validates, and
// rewrites the clamped machine block back if it drifted.

import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock, replaceMachineBlock } from './common.js';
import {
  readFileSafe,
  writeFileSafe,
  deleteFileSafe,
  parseMachineBlock,
} from '../lib/workspace.js';

// INTEGRATION: validate.js returns { ok, errors, fixed } (not a clamped-in-place
// object). We use `.fixed` and log `.errors`; feature-detect defensively.
import {
  validateScore,
  loadRubricById,
  sanitizeRubricId,
  DEFAULT_RUBRIC_ID,
  GENERIC_RUBRIC_ID,
} from '../lib/validate.js';
import { fetchJd } from './compile-jd.js';
import { marketContextFor } from '../lib/market.js';

/**
 * Resolve the scoring TARGET into { rubricId, rubric, jdText, targetLabel }.
 *
 * Two modes:
 *  - Role profile: `rubricId` names a rubrics/<id>.yaml (default: sde-switcher).
 *  - Specific JD:  `jdText` (pasted) or `jdUrl` (fetched) → scored with the
 *    role-agnostic `_generic` backbone PLUS the JD's own must-haves as the lens.
 *
 * A JD target always wins over a rubricId. Returns a rubric object the prompt
 * and validator both consume, plus the JD text (empty string in role mode).
 */
async function resolveTarget({ runId, rubricId, jdText, jdUrl }) {
  let text = (jdText || '').trim();
  if (!text && jdUrl) {
    sse.progress(runId, `Fetching the job description…`);
    try {
      text = await fetchJd(jdUrl);
    } catch (err) {
      // Non-fatal: fall back to role scoring, but tell the user why.
      sse.progress(runId, `Couldn't fetch that JD URL (${err.message}); scoring against the role profile instead.`);
      text = '';
    }
  }

  if (text) {
    return {
      mode: 'jd',
      rubricId: GENERIC_RUBRIC_ID,
      rubric: loadRubricById(GENERIC_RUBRIC_ID),
      jdText: text,
      targetLabel: 'the pasted job description',
    };
  }

  const wanted = sanitizeRubricId(rubricId) || DEFAULT_RUBRIC_ID;
  const rubric = loadRubricById(wanted);
  const label = (rubric.meta && (rubric.meta.label || rubric.meta.persona)) || wanted;
  return { mode: 'role', rubricId: wanted, rubric, jdText: '', targetLabel: label };
}

/**
 * Run the score action for resume version N against the SSE run.
 * @param {object} o { runId, resumeVersion, rubricId?, jdText?, jdUrl? }
 */
export async function runScore({ runId, resumeVersion = 0, rubricId, jdText, jdUrl }) {
  const N = Number(resumeVersion) || 0;
  const outPath = `scores/v${N}.md`;
  try {
    sse.progress(runId, `Reading resume v${N}…`);

    let target;
    try {
      target = await resolveTarget({ runId, rubricId, jdText, jdUrl });
    } catch (err) {
      // Unknown/invalid rubric id — fail with a clear message, not a crash.
      sse.fail(runId, `Couldn't load the scoring target: ${err.message}`, FALLBACK.score);
      return;
    }

    const ctxLines = [
      `- Score resume VERSION: ${N}.`,
      `- Read the resume from \`workspace/resumes/v${N}/resume.md\`.`,
      `- Apply \`rubrics/${target.rubricId}.yaml\` exactly as the scoring instrument.`,
      `- Scoring target: **${target.targetLabel}**.`,
      `- Write the report to \`workspace/${outPath}\` (Markdown body + one \`\`\`yaml machine block).`,
    ];
    if (target.mode === 'jd') {
      ctxLines.push(
        '',
        '### Scoring against a SPECIFIC job description',
        'You are judging fit for the posting below. The `_generic` rubric gives the',
        'cross-role fundamentals; the `jd_alignment` dimension (highest weight) must',
        'be scored by how well the resume evidences THIS posting\'s stated must-haves.',
        'Do NOT invent requirements not present in the JD text. Quote the resume for',
        'requirements you count as met.',
        '',
        '#### Job description text',
        target.jdText,
      );
    } else {
      // Role mode: if we've mined a market profile for this role, hand the
      // scorer real-market context so "what this role demands" reflects actual
      // postings, not just the rubric's static bands. Absent profile → omitted.
      const market = marketContextFor(target.rubricId);
      if (market) {
        ctxLines.push(
          '',
          '### Real-market context for this role',
          'The following is what this role actually demands across real, currently-open',
          'postings (mined from public boards). Use it to calibrate how much weight a',
          'missing table-stakes skill should cost — but score ONLY what is on the resume;',
          'do not credit or penalize for anything not evidenced there.',
          '',
          market,
        );
      }
    }

    // Clear any prior report for this version FIRST. Re-scoring against a
    // different target (a new role profile or a JD) must start from the resume,
    // not an existing scores/v{N}.md — otherwise the model anchors on the stale
    // verdict and dimensions instead of applying the freshly-chosen rubric.
    deleteFileSafe(outPath);

    sse.progress(runId, `Scoring against ${target.mode === 'jd' ? 'the job description' : target.targetLabel}…`);
    await runClaude({
      promptFile: 'prompts/score.md',
      extraInput: contextBlock(ctxLines),
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    // Re-read what the model wrote and re-validate the machine block.
    sse.progress(runId, 'Validating score…');
    let raw;
    try {
      raw = readFileSafe(outPath);
    } catch {
      throw new Error(`score prompt did not produce ${outPath}`);
    }

    const machine = parseMachineBlock(raw);
    let result = { overall: null, clamped: false, errors: [] };
    if (machine) {
      // Validate against the SAME rubric we scored with (not the cached default).
      const v = validateScore(machine, target.rubric);
      const fixed = v && v.fixed ? v.fixed : machine;
      // Enrich each dimension with its human label from the rubric, so the
      // dashboard renders proper names for ANY rubric (not just the ids the
      // client happens to hardcode). Keeps role profiles self-describing.
      const labelById = buildLabelIndex(target.rubric);
      let enriched = false;
      for (const d of fixed.dimensions || []) {
        if (d && d.id && labelById[d.id] && d.label !== labelById[d.id]) {
          d.label = labelById[d.id];
          enriched = true;
        }
      }
      result = { overall: fixed.overall ?? null, clamped: false, errors: (v && v.errors) || [] };
      // Rewrite the machine block in place if validation clamped anything OR we
      // added labels, so the file the dashboard renders matches trusted values.
      const clampedErrs = v && Array.isArray(v.errors) && v.errors.length > 0;
      if (clampedErrs) result.clamped = true;
      if (clampedErrs || enriched) {
        const rewritten = replaceMachineBlock(raw, fixed);
        if (rewritten !== raw) writeFileSafe(outPath, rewritten);
      }
    } else {
      // No machine block usually means the model wrote a `## Blocked` section
      // (unreadable resume). That's a legitimate, honest output — surface it.
      result.errors = ['no machine block (likely a Blocked report)'];
    }

    sse.done(runId, {
      wrote: [outPath],
      result: {
        resumeVersion: N,
        overall: result.overall,
        clamped: result.clamped,
        validation: result.errors,
        target: { mode: target.mode, rubricId: target.rubricId, label: target.targetLabel },
      },
    });
  } catch (err) {
    const fallback = FALLBACK.score;
    sse.fail(runId, describe(err), fallback);
  }
}

/** id → label map from a rubric's dimensions (skips entries without both). */
function buildLabelIndex(rubric) {
  const out = {};
  for (const d of (rubric && rubric.dimensions) || []) {
    if (d && d.id && d.label) out[d.id] = d.label;
  }
  return out;
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — AI scoring is unavailable.';
    return `Claude scoring failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'score action failed';
}
