// mine-jds.js — the `mine-jds` action (market calibration from real JDs).
//
// Fetches N real, currently-open JDs for a role from the public ATS boards
// (reusing search-jobs.mjs with content on), hands their bodies to the local
// claude via prompts/mine-jds.md, and validates the data/market/<role>.yaml the
// model writes. This is the "web data" path: it turns real postings into a
// sourced market profile that calibrates rubrics + grounds JD scoring + powers
// the "what this role wants" view.
//
// PRIVACY: identical posture to search — only the role keywords leave the
// machine, to the three public ATS hosts. No resume, no PII. The JD bodies are
// public listings.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError, REPO_ROOT } from '../lib/claude.js';
import { contextBlock } from './common.js';
import { readMarketProfile, sanitizeRoleId } from '../lib/market.js';

const MINE_TIMEOUT_MS = 60_000; // JD bodies are heavier to pull than a title-only search

/** Spawn search-jobs.mjs (the allowlisted networked script) with content on.
 *  This action makes NO network calls itself — all egress is inside that child. */
function fetchJdsWithContent(query) {
  return new Promise((resolvePromise, reject) => {
    const script = resolve(REPO_ROOT, 'scripts', 'search-jobs.mjs');
    let child;
    try {
      child = spawn(process.execPath, [script, JSON.stringify({ ...query, withContent: true })], {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(new Error(`could not launch the JD fetcher: ${err.message}`));
      return;
    }
    let out = '';
    let errText = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error('JD fetch timed out'));
    }, MINE_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { errText += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(err.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(errText.trim() || `fetcher exited ${code}`));
      try { resolvePromise(JSON.parse(out.trim())); }
      catch { reject(new Error('fetcher output was not valid JSON')); }
    });
  });
}

/** Build the numbered JD batch the prompt reads. Trims each body to keep the
 *  context bounded; the mining prompt only needs requirements, not prose. */
function buildBatch(jobs, perJdCap) {
  return jobs
    .filter((j) => (j.description || '').trim().length > 200) // skip stubs
    .map((j, i) => {
      const body = (j.description || '').slice(0, perJdCap);
      return `### JD ${i + 1}: ${j.title} — ${j.company}\n${body}`;
    })
    .join('\n\n');
}

/**
 * @param {object} o
 *   { runId, roleId, roleLabel, keywords[], locations[], limit }
 */
export async function runMineJds({ runId, roleId, roleLabel, keywords = [], locations = [], limit = 40 }) {
  const rid = sanitizeRoleId(roleId);
  if (!rid) {
    sse.fail(runId, `Invalid role id "${roleId}".`, 'Pick a role to mine.');
    return;
  }
  const label = String(roleLabel || rid).slice(0, 60);
  const outPath = `data/market/${rid}.yaml`;

  try {
    sse.progress(runId, `Fetching real ${label} postings from public boards…`);
    let jobs = [];
    try {
      const res = await fetchJdsWithContent({ keywords, locations, limit: Math.min(Number(limit) || 40, 80) });
      jobs = res.jobs || [];
    } catch (err) {
      sse.fail(runId, `Couldn't fetch postings: ${err.message}`, MINE_FALLBACK(rid, keywords));
      return;
    }

    let withBodies = jobs.filter((j) => (j.description || '').trim().length > 200);
    // Cap the batch: a huge context makes the model slow/unreliable. ~20 real
    // postings is plenty to establish frequencies, and keeps us well within a
    // single turn. Prefer the most recently-updated (already sorted by search).
    const MAX_JDS = 20;
    if (withBodies.length > MAX_JDS) withBodies = withBodies.slice(0, MAX_JDS);
    if (withBodies.length < 5) {
      sse.fail(
        runId,
        `Only found ${withBodies.length} postings with usable descriptions for “${label}”. ` +
          `Broaden the keywords or add more company boards in Settings, then try again.`,
        MINE_FALLBACK(rid, keywords),
      );
      return;
    }

    sse.progress(runId, `Reading ${withBodies.length} real postings to learn what the role demands…`);

    // Per-JD cap keeps the whole batch within a sane context window. JD bodies
    // front-load the requirements, so 3500 chars captures them without the
    // boilerplate tail (benefits/EEO/etc.).
    const batch = buildBatch(withBodies, 3500);

    const ctx = contextBlock([
      `- roleId: \`${rid}\` → write the profile to \`${outPath}\`.`,
      `- role label: **${label}**.`,
      `- postings_analyzed: ${withBodies.length} (only count requirements actually present in them).`,
      '- Follow prompts/mine-jds.md exactly; every frequency must be countable and every example a real quote.',
      '',
      `### Real ${label} job descriptions (${withBodies.length})`,
      batch,
    ]);

    await runClaude({
      promptFile: 'prompts/mine-jds.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    sse.progress(runId, 'Validating the market profile…');
    const profile = readMarketProfile(rid);
    if (!profile) {
      throw new Error(`mine-jds did not produce a valid ${outPath}`);
    }

    sse.done(runId, {
      wrote: [outPath],
      result: {
        roleId: rid,
        label,
        postingsAnalyzed: profile.mined?.postings_analyzed ?? withBodies.length,
        requirements: Array.isArray(profile.requirements) ? profile.requirements.length : 0,
        tableStakes: Array.isArray(profile.table_stakes) ? profile.table_stakes.length : 0,
      },
    });
  } catch (err) {
    sse.fail(runId, describe(err), MINE_FALLBACK(rid, keywords));
  }
}

function MINE_FALLBACK(roleId, keywords) {
  const kw = (keywords || []).join(',') || 'data analyst';
  return (
    `Mine it in your terminal: node scripts/search-jobs.mjs --keywords "${kw}" --withContent > /tmp/jds.json, ` +
    `then hand the descriptions to: claude -p "$(cat prompts/mine-jds.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir . ` +
    `(roleId: ${roleId}).`
  );
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot mine JDs.';
    return `mine-jds failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'mine-jds action failed';
}
