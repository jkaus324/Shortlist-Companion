// search-jobs.js — the `search-jobs` action (job discovery).
//
// Spawns scripts/search-jobs.mjs (the host-locked, allowlisted networked script)
// with the user's query, then persists the normalized results to
// workspace/jobs/index.yaml. Merges with any existing index so previously-scored
// fit and pursued-slug pointers survive a re-search.
//
// PRIVACY: the query (keywords/locations) is all that leaves the machine, and
// only to the three public ATS APIs. No resume, no profile, no PII — discovery
// reads public listings. The resume stays put until the user chooses to apply.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import * as sse from '../lib/sse.js';
import { ClaudeError, REPO_ROOT } from '../lib/claude.js';
import { FALLBACK } from './common.js';
import { yamlDump } from './common.js';
import { readJobsIndex, writeFileSafe } from '../lib/workspace.js';

/** Run the child job searcher. Resolves the parsed { jobs, meta } on success. */
function runSearchScript(query) {
  return new Promise((resolvePromise, reject) => {
    const script = resolve(REPO_ROOT, 'scripts', 'search-jobs.mjs');
    let child;
    try {
      child = spawn(process.execPath, [script, JSON.stringify(query)], {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(new Error(`could not launch the job searcher: ${err.message}`));
      return;
    }
    let out = '';
    let errText = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error('job search timed out'));
    }, 45_000);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { errText += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(err.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(errText.trim() || `searcher exited ${code}`));
      try {
        resolvePromise(JSON.parse(out.trim()));
      } catch {
        reject(new Error('searcher output was not valid JSON'));
      }
    });
  });
}

/**
 * @param {object} o { runId, keywords, locations, limit }
 *   keywords/locations may be arrays or comma strings; both are normalized by
 *   the child script.
 */
export async function runSearchJobs({ runId, keywords, locations, limit, boards }) {
  try {
    const query = {
      keywords: keywords ?? [],
      locations: locations ?? [],
      limit: Number(limit) > 0 ? Number(limit) : 40,
      // Optional per-search company subset (Jobs quick-pick); null → saved set.
      boards: Array.isArray(boards) && boards.length ? boards : null,
    };
    const scope = query.boards ? `${query.boards.length} selected companies` : 'your saved companies';
    sse.progress(runId, `Searching ${scope}…`);

    const { jobs, meta } = await runSearchScript(query);

    sse.progress(runId, `Found ${meta.matched} matches across ${meta.boardsSearched} boards. Saving…`);

    // Merge with the existing index so fit scores / pursued pointers persist.
    const prev = readJobsIndex();
    const prevById = new Map((prev.jobs || []).map((j) => [j.id, j]));
    const now = new Date().toISOString();

    const merged = jobs.map((j) => {
      const old = prevById.get(j.id);
      return {
        ...j,
        // Preserve prior fit + pursuit state on re-search.
        fit_score: old && typeof old.fit_score === 'number' ? old.fit_score : null,
        pursued_slug: old?.pursued_slug ?? null,
        discovered: old?.discovered ?? now,
      };
    });

    // Keep previously-discovered jobs that this search didn't return but that the
    // user already pursued — losing a pursued job from the list would be jarring.
    for (const old of prev.jobs || []) {
      if (old.pursued_slug && !merged.some((j) => j.id === old.id)) {
        merged.push(old);
      }
    }

    const doc = {
      jobs: merged,
      // Stamp the query too, so "last fetched" can show what was searched.
      last_search: { at: now, keywords: query.keywords, locations: query.locations, ...meta },
    };
    writeFileSafe('jobs/index.yaml', yamlDump(doc));

    sse.done(runId, {
      wrote: ['jobs/index.yaml'],
      result: {
        returned: jobs.length,
        matched: meta.matched,
        boardsSearched: meta.boardsSearched,
        boardsFailed: meta.boardsFailed,
        errors: meta.errors || [],
      },
    });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK['search-jobs']);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) return `Job search failed: ${err.message}`;
  return err && err.message ? err.message : 'search-jobs action failed';
}
