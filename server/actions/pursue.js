// pursue.js — the `pursue` action: promote a discovered job into the JD flow.
//
// A discovered job (jobs/<id>/) becomes a first-class pursued JD (jds/<slug>/)
// so the EXISTING pipeline — tailor, cover-note, screening, export — applies
// unchanged. This is deterministic (no AI): we already have the JD text and the
// company/role metadata from discovery, so we just materialize the JD folder and
// point the job's index entry at its new slug.

import * as sse from '../lib/sse.js';
import { slugify } from './compile-jd.js';
import { FALLBACK, yamlDump } from './common.js';
import {
  existsSafe,
  readFileSafe,
  writeFileSafe,
  readJobsIndex,
  listJDs,
} from '../lib/workspace.js';

/** Derive a unique, folder-safe slug from company + title, avoiding collisions. */
function uniqueSlug(job) {
  const base =
    slugify(`${job.company || job.source || 'job'}-${job.title || job.id}`) || slugify(job.id);
  const existing = new Set(listJDs().map((j) => j.slug));
  if (!existing.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}-${i}`.slice(0, 79);
    if (!existing.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`.slice(0, 79); // pragmatic last resort
}

/** @param {object} o { runId, jobId } */
export async function runPursue({ runId, jobId }) {
  try {
    if (!jobId) throw new Error('pursue requires a jobId');
    const index = readJobsIndex();
    const job = (index.jobs || []).find((j) => j.id === jobId);
    if (!job) throw new Error(`no discovered job "${jobId}" — run a search first`);

    // If already pursued, just report the existing slug (idempotent).
    if (job.pursued_slug && existsSafe(`jds/${job.pursued_slug}/jd.md`)) {
      sse.done(runId, {
        wrote: [],
        result: { jobId, slug: job.pursued_slug, alreadyPursued: true },
      });
      return;
    }

    sse.progress(runId, `Adding ${job.company || ''} ${job.title} to your pursued jobs…`);
    const slug = uniqueSlug(job);

    // Materialize jds/<slug>/jd.md — reuse the fetched posting if fit already
    // fetched it, else write a stub header pointing at the source URL.
    let jdBody;
    const fetchedRel = `jobs/${jobId}/jd.md`;
    if (existsSafe(fetchedRel)) {
      jdBody = readFileSafe(fetchedRel);
    } else {
      jdBody =
        `# ${job.title}\n\n> ${job.company || ''} · ${job.location || ''} · [source](${job.url})\n\n` +
        `_Full description not yet fetched. Run "Assess fit" on this job, or open the source link above._\n`;
    }
    writeFileSafe(`jds/${slug}/jd.md`, jdBody);

    // status.yaml — same shape compile-jd writes (schemas.md "compile-jd").
    const now = new Date().toISOString();
    const status = {
      stage: 'tailored',
      company: job.company || null,
      role: job.title || null,
      source_url: job.url || null,
      source_job_id: jobId,
      created: now,
      tailored_resume: null,
      dates: { tailored: null, applied: null, shortlisted: null, rejected: null },
    };
    writeFileSafe(`jds/${slug}/status.yaml`, yamlDump(status));

    // Point the discovered-job entry at its new slug.
    const doc = readJobsIndex();
    const entry = (doc.jobs || []).find((j) => j.id === jobId);
    if (entry) {
      entry.pursued_slug = slug;
      writeFileSafe('jobs/index.yaml', yamlDump(doc));
    }

    sse.done(runId, {
      wrote: [`jds/${slug}/jd.md`, `jds/${slug}/status.yaml`, 'jobs/index.yaml'],
      result: { jobId, slug, alreadyPursued: false },
    });
  } catch (err) {
    sse.fail(runId, err?.message || 'pursue action failed', FALLBACK.pursue);
  }
}
