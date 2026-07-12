// compile-jd.js — the `compile-jd` action.
//
// Turns pasted JD text OR a URL into jds/<slug>/{jd.md,status.yaml}. If a URL is
// given we FIRST fetch it via the SSRF-guarded child process scripts/fetch-jd.mjs
// (the only networked script). On fetch failure we emit an error telling the user
// to paste the text instead. The model derives the slug + cleans the JD; the
// server reports the slug back so the client can route the next action.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError, REPO_ROOT } from '../lib/claude.js';
import { FALLBACK, contextBlock } from './common.js';
import { listJDs } from '../lib/workspace.js';

/**
 * Run the child fetcher for a URL. Resolves clean text on success; rejects with
 * a descriptive Error on failure (the server maps that to a paste-the-text hint).
 */
export function fetchJd(url) {
  return new Promise((resolvePromise, reject) => {
    const script = resolve(REPO_ROOT, 'scripts', 'fetch-jd.mjs');
    let child;
    try {
      // node scripts/fetch-jd.mjs <url> — stdout = clean text, exit 1 = fail.
      child = spawn(process.execPath, [script, url], {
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
    }, 20_000);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { errText += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(err.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolvePromise(out.trim());
      else reject(new Error(errText.trim() || `fetcher exited ${code}`));
    });
  });
}

/** Slugify a candidate slug/name to the folder-safe form. */
export function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** @param {object} o { runId, text, url, slug } */
export async function runCompileJd({ runId, text, url, slug }) {
  try {
    let jdText = (text || '').trim();

    if (!jdText && url) {
      sse.progress(runId, `Fetching JD from ${url}…`);
      try {
        jdText = await fetchJd(url);
      } catch (err) {
        // Distinct fallback: fetch failed → paste the text instead.
        sse.fail(
          runId,
          `Couldn't fetch that URL (${err.message}). Paste the JD text instead.`,
          FALLBACK['fetch-jd'],
        );
        return;
      }
    }

    if (!jdText) {
      sse.fail(runId, 'No JD text or URL provided.', FALLBACK['compile-jd']);
      return;
    }

    const suggested = slug ? slugify(slug) : '';
    sse.progress(runId, 'Structuring the job description…');

    const ctx = contextBlock([
      suggested
        ? `- Use this slug: \`${suggested}\` → write to \`workspace/jds/${suggested}/\`.`
        : '- Derive a short slug `<company>-<role-token>` and write to `workspace/jds/<slug>/`.',
      '- Create `jd.md` (cleaned) and `status.yaml` (stage: tailored, created: <now>).',
      '- Do NOT invent requirements not in the source. The raw JD text is below.',
      '',
      '### Raw JD source',
      jdText,
    ]);

    // Snapshot existing slugs so we can detect the newly-created one if the
    // model doesn't echo it in a machine-readable way.
    const before = new Set(listJDs().map((j) => j.slug));

    await runClaude({
      promptFile: 'prompts/compile-jd.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    // Resolve the produced slug: prefer the suggested one if it now exists,
    // else the first slug that appeared since we started.
    const after = listJDs().map((j) => j.slug);
    let producedSlug = suggested && after.includes(suggested) ? suggested : null;
    if (!producedSlug) producedSlug = after.find((s) => !before.has(s)) || null;

    if (!producedSlug) {
      throw new Error('compile-jd did not create a jds/<slug>/ folder');
    }

    sse.done(runId, { wrote: [`jds/${producedSlug}/jd.md`, `jds/${producedSlug}/status.yaml`], result: { slug: producedSlug } });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK['compile-jd']);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot compile the JD.';
    return `compile-jd failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'compile-jd action failed';
}
