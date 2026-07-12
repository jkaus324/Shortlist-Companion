// server.js — the Express orchestrator for Shortlist Companion.
//
// A thin, local-only bridge between the React dashboard (localhost:5173) and
// (a) the workspace/ files and (b) the user's local `claude` CLI. It holds NO
// durable state the files don't — every read derives from disk, every write is
// a file. Actions are async: POST returns { runId }, the client streams
// GET /api/actions/stream/:runId (SSE). See API.md for the full contract.
//
// PRIVACY: this server makes NO outbound network calls. It spawns the user's
// `claude` (their AI — explicitly allowed) and the SSRF-guarded fetch-jd child
// process, and binds to loopback only. The egress guard (scripts/check-egress.mjs)
// scans this tree; the single `app.listen` is annotated below.

import { extname, join } from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

import express from 'express';
import cors from 'cors';
import multer from 'multer';

import { runDoctor } from '../scripts/doctor.mjs';
import {
  resolveWorkspace,
  readFileSafe,
  writeFileSafe,
  existsSafe,
  buildTree,
  parseMachineBlock,
  parseChangesMd,
} from './lib/workspace.js';
import * as sse from './lib/sse.js';
import { yamlLoad, yamlDump } from './actions/common.js';
import { listRubrics } from './lib/validate.js';
import { readBoards, writeBoards, readPreferences, writePreferences, readCatalog } from './lib/config.js';

import { runUpload } from './actions/upload.js';
import { runScore } from './actions/score.js';
import { runRewrite } from './actions/rewrite.js';
import { runCompileJd } from './actions/compile-jd.js';
import { runTailor } from './actions/tailor.js';
import { runJdWriter } from './actions/jd-writers.js';
import { runExport } from './actions/export.js';
import { runSearchJobs } from './actions/search-jobs.js';
import { runFit } from './actions/fit.js';
import { runPursue } from './actions/pursue.js';
import { runApplyPrep } from './actions/apply-prep.js';
import { runMineJds } from './actions/mine-jds.js';
import { startDeepDive, answerDeepDive } from './actions/deep-dive.js';
import { startRefine, messageRefine, undoRefine } from './actions/refine-resume.js';
import { listMarketProfiles, readMarketProfile } from './lib/market.js';
import { listProfiles, createProfile, setActiveProfile, renameProfile, deleteProfile } from './lib/profiles.js';

const PORT = Number(process.env.PORT || 8787);
// The active profile can change at runtime, so the workspace dir must be
// resolved PER REQUEST, never captured once. These helpers always reflect the
// currently-active profile.
const workspaceDir = () => resolveWorkspace();
const exportsDir = () => {
  const d = join(workspaceDir(), 'exports');
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return d;
};

const app = express();
app.use(express.json({ limit: '2mb' }));
// CORS: the dashboard on Vite's default port. Local-only.
app.use(cors({ origin: ['http://localhost:5173', 'http://127.0.0.1:5173'] }));

// --- helpers -----------------------------------------------------------------

/** Wrap an async route so thrown errors become JSON 500s (never crash). */
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((err) => {
    if (!res.headersSent) res.status(500).json({ error: err?.message || 'internal error' });
  });

/** Kick off an SSE-backed action: create a run, start it detached, return runId. */
function startRun(runner, args, res, extra = {}) {
  const runId = sse.createRun();
  // Fire-and-forget: the runner drives the SSE run to a terminal event itself.
  Promise.resolve(runner({ runId, ...args })).catch((err) => {
    sse.fail(runId, err?.message || 'action crashed', 'See AGENTS.md for the terminal-fallback command.');
  });
  res.json({ runId, ...extra });
}

// --- health / doctor ---------------------------------------------------------

app.get('/api/doctor', wrap(async (_req, res) => {
  res.json(await runDoctor());
}));

// --- workspace reads ----------------------------------------------------------

app.get('/api/workspace/tree', wrap(async (_req, res) => {
  res.json(buildTree());
}));

// Selectable scoring targets (role profiles from rubrics/*.yaml). The `_generic`
// JD backbone is excluded by listRubrics(); JD scoring is a separate mode.
app.get('/api/rubrics', wrap(async (_req, res) => {
  res.json({ rubrics: listRubrics() });
}));

// --- profiles (multiple people, each an isolated workspace) ------------------

app.get('/api/profiles', wrap(async (_req, res) => {
  res.json(listProfiles());
}));

app.post('/api/profiles', wrap(async (req, res) => {
  const name = req.body?.name;
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name required' });
  const rec = createProfile(name);
  // Switch to the freshly-created profile so the user lands in it.
  setActiveProfile(rec.id);
  res.json({ ok: true, created: rec, ...listProfiles() });
}));

app.post('/api/profiles/active', wrap(async (req, res) => {
  try {
    setActiveProfile(req.body?.id);
    res.json({ ok: true, ...listProfiles() });
  } catch (err) { res.status(400).json({ error: err?.message || 'could not switch profile' }); }
}));

app.patch('/api/profiles/:id', wrap(async (req, res) => {
  try {
    renameProfile(req.params.id, req.body?.name);
    res.json({ ok: true, ...listProfiles() });
  } catch (err) { res.status(400).json({ error: err?.message || 'could not rename' }); }
}));

app.delete('/api/profiles/:id', wrap(async (req, res) => {
  try {
    deleteProfile(req.params.id);
    res.json({ ok: true, ...listProfiles() });
  } catch (err) { res.status(400).json({ error: err?.message || 'could not delete' }); }
}));

// --- customization: data/*.yaml (job boards + preferences) -------------------

app.get('/api/config', wrap(async (_req, res) => {
  res.json({ boards: readBoards(), preferences: readPreferences(), catalog: readCatalog() });
}));

app.put('/api/config/boards', wrap(async (req, res) => {
  try {
    const boards = writeBoards(req.body?.boards);
    res.json({ ok: true, boards });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'invalid boards payload' });
  }
}));

app.put('/api/config/preferences', wrap(async (req, res) => {
  try {
    // Guard default_rubric against the real rubric registry (a valid id shape
    // that names no file would silently break scoring otherwise).
    const wanted = req.body?.default_rubric;
    if (typeof wanted === 'string') {
      const ids = new Set(listRubrics().map((r) => r.id));
      if (!ids.has(wanted)) {
        return res.status(400).json({ error: `unknown rubric "${wanted}"` });
      }
    }
    const preferences = writePreferences(req.body);
    res.json({ ok: true, preferences });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'invalid preferences payload' });
  }
}));

app.get('/api/workspace/file', wrap(async (req, res) => {
  const p = String(req.query.path || '');
  if (!p) return res.status(400).json({ error: 'path query param required' });
  try {
    const raw = readFileSafe(p); // path-traversal guarded in the lib
    res.json({ raw });
  } catch (err) {
    // Traversal attempts and missing files both land here; 400 vs 404 by message.
    const msg = err?.message || 'cannot read file';
    const code = /escape|relative|invalid/i.test(msg) ? 400 : 404;
    res.status(code).json({ error: msg });
  }
}));

app.get('/api/workspace/score/:version', wrap(async (req, res) => {
  const n = String(req.params.version).replace(/^v/i, '');
  const rel = `scores/v${n}.md`;
  if (!existsSafe(rel)) return res.status(404).json({ error: `no score for v${n}` });
  const raw = readFileSafe(rel);
  res.json({ machine: parseMachineBlock(raw), body: stripMachineBlock(raw), raw });
}));

app.get('/api/workspace/diff/:version', wrap(async (req, res) => {
  const n = String(req.params.version).replace(/^v/i, '');
  const rel = `resumes/v${n}/changes.md`;
  if (!existsSafe(rel)) return res.status(404).json({ error: `no changes.md for v${n}` });
  const raw = readFileSafe(rel);
  res.json({ entries: parseChangesMd(raw), raw });
}));

// Read a resume version's markdown (for the View tab).
app.get('/api/workspace/resume/:version', wrap(async (req, res) => {
  const n = String(req.params.version).replace(/^v/i, '');
  if (!/^\d+$/.test(n)) return res.status(400).json({ error: 'invalid version' });
  const rel = `resumes/v${n}/resume.md`;
  if (!existsSafe(rel)) return res.status(404).json({ error: `no resume for v${n}` });
  res.json({ version: Number(n), raw: readFileSafe(rel) });
}));

// Save an inline edit to a resume version's markdown. Direct user edit (no AI),
// so no changes.md entry — the version DAG is unchanged, just its content tweaked.
app.put('/api/workspace/resume/:version', wrap(async (req, res) => {
  const n = String(req.params.version).replace(/^v/i, '');
  if (!/^\d+$/.test(n)) return res.status(400).json({ error: 'invalid version' });
  const rel = `resumes/v${n}/resume.md`;
  if (!existsSafe(rel)) return res.status(404).json({ error: `no resume for v${n}` });
  const raw = req.body?.raw;
  if (typeof raw !== 'string' || !raw.trim()) {
    return res.status(400).json({ error: 'raw (non-empty string) required' });
  }
  if (raw.length > 200_000) return res.status(400).json({ error: 'resume too large' });
  writeFileSafe(rel, raw);
  res.json({ ok: true, version: Number(n) });
}));

app.get('/api/workspace/jd/:slug', wrap(async (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  if (!slug) return res.status(400).json({ error: 'invalid slug' });
  if (!existsSafe(`jds/${slug}/jd.md`) && !existsSafe(`jds/${slug}/status.yaml`)) {
    return res.status(404).json({ error: `no JD "${slug}"` });
  }
  const analysisRaw = existsSafe(`jds/${slug}/analysis.md`) ? readFileSafe(`jds/${slug}/analysis.md`) : null;
  res.json({
    jd: existsSafe(`jds/${slug}/jd.md`) ? readFileSafe(`jds/${slug}/jd.md`) : null,
    analysis: analysisRaw
      ? { body: stripMachineBlock(analysisRaw), machine: parseMachineBlock(analysisRaw), raw: analysisRaw }
      : null,
    coverNote: existsSafe(`jds/${slug}/cover-note.md`) ? readFileSafe(`jds/${slug}/cover-note.md`) : null,
    screeningAnswers: existsSafe(`jds/${slug}/screening-answers.md`)
      ? readFileSafe(`jds/${slug}/screening-answers.md`)
      : null,
    application: existsSafe(`jds/${slug}/application.md`)
      ? readFileSafe(`jds/${slug}/application.md`)
      : null,
    status: existsSafe(`jds/${slug}/status.yaml`) ? yamlLoad(readFileSafe(`jds/${slug}/status.yaml`)) : null,
  });
}));

app.get('/api/workspace/job/:id', wrap(async (req, res) => {
  const id = sanitizeSlug(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid job id' });
  const fitRaw = existsSafe(`jobs/${id}/fit.md`) ? readFileSafe(`jobs/${id}/fit.md`) : null;
  res.json({
    jd: existsSafe(`jobs/${id}/jd.md`) ? readFileSafe(`jobs/${id}/jd.md`) : null,
    fit: fitRaw
      ? { body: stripMachineBlock(fitRaw), machine: parseMachineBlock(fitRaw), raw: fitRaw }
      : null,
  });
}));

// --- JD status PATCH (non-AI write) ------------------------------------------

const STAGES = new Set(['tailored', 'applied', 'shortlisted', 'rejected']);

app.patch('/api/workspace/jd/:slug/status', wrap(async (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  if (!slug) return res.status(400).json({ error: 'invalid slug' });
  const stage = String(req.body?.stage || '');
  if (!STAGES.has(stage)) {
    return res.status(400).json({ error: `stage must be one of ${[...STAGES].join(', ')}` });
  }
  const rel = `jds/${slug}/status.yaml`;
  if (!existsSafe(rel)) return res.status(404).json({ error: `no JD "${slug}"` });

  const status = yamlLoad(readFileSafe(rel)) || {};
  status.stage = stage;
  status.dates = status.dates || {};
  status.dates[stage] = new Date().toISOString(); // stamp the transition date
  writeFileSafe(rel, yamlDump(status));
  res.json({ ok: true, status });
}));

// --- actions (SSE) -----------------------------------------------------------

// Multipart upload → save raw file under resumes/v0/, then parse to resume.md.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB resume cap
});

app.post('/api/actions/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file uploaded (field name: "file")' });
  const ext = (extname(req.file.originalname) || '.md').toLowerCase();
  const safeExt = ['.pdf', '.docx', '.doc', '.md', '.markdown', '.txt'].includes(ext) ? ext : '.bin';
  const uploadRel = `resumes/v0/upload${safeExt}`;
  // Store the raw bytes into the ACTIVE profile's workspace (resolved now).
  const ws = workspaceDir();
  const abs = join(ws, 'resumes', 'v0', `upload${safeExt}`);
  mkdirSync(join(ws, 'resumes', 'v0'), { recursive: true });
  writeFileSync(abs, req.file.buffer); // local disk write only, no network
  startRun(runUpload, { uploadRelPath: uploadRel, originalName: req.file.originalname }, res);
}));

app.post('/api/actions/score', wrap(async (req, res) => {
  const { resumeVersion, rubricId, jdText, jdUrl } = req.body || {};
  startRun(runScore, { resumeVersion: resumeVersion ?? 0, rubricId, jdText, jdUrl }, res);
}));

app.post('/api/actions/rewrite', wrap(async (req, res) => {
  startRun(runRewrite, { baseVersion: req.body?.baseVersion ?? 0 }, res);
}));

app.post('/api/actions/compile-jd', wrap(async (req, res) => {
  const { text, url, slug } = req.body || {};
  // Return the caller-provided slug immediately when present; otherwise the
  // model derives it and the client picks it up from the `done` event.
  startRun(runCompileJd, { text, url, slug }, res, { slug: slug || null });
}));

app.post('/api/actions/tailor', wrap(async (req, res) => {
  startRun(runTailor, { slug: req.body?.slug, baseVersion: req.body?.baseVersion ?? 0 }, res);
}));

app.post('/api/actions/cover-note', wrap(async (req, res) => {
  startRun((a) => runJdWriter('cover-note', a), { slug: req.body?.slug }, res);
}));

app.post('/api/actions/screening', wrap(async (req, res) => {
  startRun((a) => runJdWriter('screening', a), { slug: req.body?.slug }, res);
}));

app.post('/api/actions/export', wrap(async (req, res) => {
  const { resumeVersion, slug, template, paper } = req.body || {};
  startRun(runExport, { resumeVersion, slug, template, paper }, res);
}));

// --- job discovery + apply pipeline ------------------------------------------

app.post('/api/actions/search-jobs', wrap(async (req, res) => {
  const { keywords, locations, limit, boards } = req.body || {};
  startRun(runSearchJobs, { keywords, locations, limit, boards }, res);
}));

app.post('/api/actions/fit', wrap(async (req, res) => {
  startRun(runFit, { jobId: req.body?.jobId }, res);
}));

app.post('/api/actions/pursue', wrap(async (req, res) => {
  startRun(runPursue, { jobId: req.body?.jobId }, res);
}));

app.post('/api/actions/apply-prep', wrap(async (req, res) => {
  startRun(runApplyPrep, { slug: req.body?.slug }, res);
}));

// --- market calibration (mine real JDs → data/market/<role>.yaml) ------------

app.post('/api/actions/mine-jds', wrap(async (req, res) => {
  const { roleId, roleLabel, keywords, locations, limit } = req.body || {};
  startRun(runMineJds, { roleId, roleLabel, keywords, locations, limit }, res);
}));

app.get('/api/market', wrap(async (_req, res) => {
  res.json({ profiles: listMarketProfiles() });
}));

app.get('/api/market/:roleId', wrap(async (req, res) => {
  const p = readMarketProfile(req.params.roleId);
  if (!p) return res.status(404).json({ error: `no market profile for "${req.params.roleId}"` });
  res.json(p);
}));

// SSE stream for a run.
app.get('/api/actions/stream/:runId', (req, res) => {
  const ok = sse.attach(req.params.runId, req, res);
  if (!ok) res.status(404).json({ error: 'unknown or expired runId' });
});

// --- deep-dive (multi-turn, synchronous per turn) ----------------------------

app.post('/api/actions/deep-dive/start', wrap(async (req, res) => {
  try {
    const out = await startDeepDive({ resumeVersion: req.body?.resumeVersion ?? 0 });
    res.json(out);
  } catch (err) {
    res.status(502).json({
      error: err?.message || 'deep-dive start failed',
      fallback: 'Open `claude` in the repo and run the deep-dive from prompts/deep-dive.md.',
    });
  }
}));

app.post('/api/actions/deep-dive/answer', wrap(async (req, res) => {
  const { sessionId, answer } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
  try {
    const out = await answerDeepDive({ sessionId, answer });
    res.json(out);
  } catch (err) {
    const code = err?.code === 'NO_SESSION' ? 404 : 502;
    res.status(code).json({
      error: err?.message || 'deep-dive answer failed',
      fallback: 'Open `claude` in the repo and continue the deep-dive from prompts/deep-dive.md.',
    });
  }
}));

// --- refine-resume (conversational editor, multi-turn synchronous) -----------

app.post('/api/actions/refine/start', wrap(async (req, res) => {
  try {
    const out = await startRefine({ resumeVersion: req.body?.resumeVersion ?? 0 });
    res.json(out);
  } catch (err) {
    const code = err?.code === 'NO_RESUME' ? 404 : 502;
    res.status(code).json({
      error: err?.message || 'refine start failed',
      fallback: 'Edit the resume directly on the Resume tab, or run prompts/refine-resume.md in `claude`.',
    });
  }
}));

app.post('/api/actions/refine/message', wrap(async (req, res) => {
  const { sessionId, message } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
  try {
    const out = await messageRefine({ sessionId, message });
    res.json(out);
  } catch (err) {
    const code = err?.code === 'NO_SESSION' ? 404 : 502;
    res.status(code).json({
      error: err?.message || 'refine message failed',
      fallback: 'Continue editing on the Resume tab, or run prompts/refine-resume.md in `claude`.',
    });
  }
}));

app.post('/api/actions/refine/undo', wrap(async (req, res) => {
  const { sessionId } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
  try {
    res.json(undoRefine({ sessionId }));
  } catch (err) {
    res.status(err?.code === 'NO_SESSION' ? 404 : 500).json({ error: err?.message || 'undo failed' });
  }
}));

// --- export static ------------------------------------------------------------

// Serve rendered PDFs for the preview pane. Restricted to .pdf under exports/.
// `?download=1` forces a Save-As instead of inline display.
app.get('/exports/:file', (req, res) => {
  const file = req.params.file;
  if (!/^[\w.-]+\.pdf$/.test(file)) return res.status(400).end('bad filename');
  const dir = exportsDir();
  const abs = join(dir, file);
  if (!abs.startsWith(dir) || !existsSync(abs)) return res.status(404).end('not found');
  if (req.query.download) return res.download(abs, file);
  res.sendFile(abs);
});

// --- listen -------------------------------------------------------------------

// Bind to loopback ONLY — the product's privacy guarantee. Never 0.0.0.0.
app.listen(PORT, '127.0.0.1', () => {
  // egress-ok: binds to localhost only; no outbound connections are made here.
  console.log(`Shortlist Companion server on http://127.0.0.1:${PORT} (workspace: ${workspaceDir()})`);
});

// --- small utils --------------------------------------------------------------

/** Remove the trailing ```yaml machine block so the body renders cleanly. */
function stripMachineBlock(markdown) {
  if (typeof markdown !== 'string') return markdown;
  return markdown
    .replace(/([`~]{3,})[ \t]*yaml[ \t]+machine[ \t]*\r?\n[\s\S]*?\r?\n\1[ \t]*(?=\n|$)/i, '')
    .trimEnd();
}

/** Slugs are folder names — allow only safe chars, reject traversal. */
function sanitizeSlug(s) {
  const v = String(s || '');
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(v)) return null;
  return v;
}

export { app };
