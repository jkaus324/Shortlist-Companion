// workspace.js — the workspace read/write library the server uses.
//
// The workspace/ directory is the single source of truth (see workspace/README.md).
// Everything here is confined to that directory: every path is resolved and then
// checked to still live inside the workspace root, so path traversal (`../`,
// absolute paths, symlink escapes) is rejected. No side effects on import.
//
// File-contract references:
//   - resumes/v{N}/{resume.md,meta.yaml,changes.md}  (version DAG)
//   - jds/<slug>/{jd.md,analysis.md,cover-note.md,screening-answers.md,status.yaml}
//   - scores/v{N}.md  (human markdown + one ```yaml machine block)
//
// Machine-block + changes.md schemas live in prompts/_shared/schemas.md.
//
// Dependency: js-yaml (YAML parse for meta.yaml / status.yaml / machine blocks).

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { getActiveProfileDir } from './profiles.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Resolve the workspace root — now the ACTIVE PROFILE's content directory
 * (workspace/profiles/<active>/). This single indirection re-scopes the entire
 * app to the selected person: every read/write in every action funnels through
 * here, so multi-profile isolation needs no per-action change. See profiles.js.
 *
 * On first run, ensureInitialized() (inside getActiveProfileDir) migrates any
 * legacy single-workspace content into profiles/default/.
 */
export function resolveWorkspace() {
  const root = getActiveProfileDir();
  if (!existsSync(root)) mkdirSync(root, { recursive: true });
  // Canonicalize (resolve symlinks like macOS /tmp → /private/tmp) so that all
  // downstream path containment checks compare against the same real base.
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

/**
 * Resolve a workspace-relative path to an absolute path, guaranteeing it stays
 * inside the workspace. Throws on traversal / absolute-escape. Returns the
 * absolute path. Uses realpath on the containing dir when it exists to defeat
 * symlink escapes.
 */
function safeResolve(relPath) {
  const root = resolveWorkspace();
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw new Error('workspace path must be a non-empty string');
  }
  if (isAbsolute(relPath)) {
    throw new Error(`workspace path must be relative: ${relPath}`);
  }
  // Reject NUL and other control chars outright.
  if (/\0/.test(relPath)) throw new Error('invalid path');

  const abs = resolve(root, relPath);
  const rootReal = realpathSync(root);

  // Textual containment check first (cheap, catches ../ escapes).
  const rel = relative(rootReal, abs);
  if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error(`path escapes workspace: ${relPath}`);
  }

  // Symlink-aware check: realpath the nearest existing ancestor and re-verify.
  let probe = abs;
  while (!existsSync(probe) && probe !== rootReal && probe.length > rootReal.length) {
    probe = dirname(probe);
  }
  if (existsSync(probe)) {
    const probeReal = realpathSync(probe);
    const relReal = relative(rootReal, probeReal);
    if (relReal !== '' && (relReal === '..' || relReal.startsWith('..' + sep) || isAbsolute(relReal))) {
      throw new Error(`path escapes workspace (symlink): ${relPath}`);
    }
  }
  return abs;
}

/** Read a workspace file as UTF-8 text. Throws if it escapes or is missing. */
export function readFileSafe(relPath) {
  const abs = safeResolve(relPath);
  return readFileSync(abs, 'utf8');
}

/** Write UTF-8 content to a workspace file, creating parent dirs. */
export function writeFileSafe(relPath, content) {
  const abs = safeResolve(relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return relPath;
}

/** Delete a workspace file if it exists. Path-guarded; never throws for missing. */
export function deleteFileSafe(relPath) {
  try {
    const abs = safeResolve(relPath);
    rmSync(abs, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** True if a workspace-relative path exists (never throws for missing). */
export function existsSafe(relPath) {
  try {
    return existsSync(safeResolve(relPath));
  } catch {
    return false;
  }
}

// --- small internal helpers --------------------------------------------------

function readMaybe(relPath) {
  try {
    return readFileSafe(relPath);
  } catch {
    return null;
  }
}

function loadYamlMaybe(relPath) {
  const raw = readMaybe(relPath);
  if (raw == null) return null;
  try {
    const obj = yaml.load(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function listDirNames(relDir) {
  let abs;
  try {
    abs = safeResolve(relDir);
  } catch {
    return [];
  }
  if (!existsSync(abs)) return [];
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/** Extract the trailing integer from a "v{N}" version dir name, or NaN. */
function versionNum(name) {
  const m = /^v(\d+)$/.exec(name);
  return m ? Number(m[1]) : NaN;
}

// --- resume versions ---------------------------------------------------------

/**
 * List resume versions from each resumes/v{N}/meta.yaml, sorted ascending.
 * Each entry: { version, parent, reason, created, hasChanges }.
 * hasChanges reflects the presence of a changes.md file (the why-diff).
 */
export function listResumeVersions() {
  const out = [];
  for (const name of listDirNames('resumes')) {
    const n = versionNum(name);
    if (Number.isNaN(n)) continue;
    const meta = loadYamlMaybe(`resumes/${name}/meta.yaml`) || {};
    const version = typeof meta.version === 'number' ? meta.version : n;
    out.push({
      version,
      parent: meta.parent ?? null,
      reason: meta.reason ?? null,
      created: meta.created ?? null,
      hasChanges: existsSafe(`resumes/${name}/changes.md`),
    });
  }
  out.sort((a, b) => a.version - b.version);
  return out;
}

/** Next free resume version number (max existing + 1, or 0 if none). */
export function nextResumeVersion() {
  const versions = listResumeVersions().map((v) => v.version).filter((v) => Number.isInteger(v));
  if (versions.length === 0) return 0;
  return Math.max(...versions) + 1;
}

// --- JDs ---------------------------------------------------------------------

/**
 * List JDs from jds/<slug>/status.yaml + analysis machine block.
 * Each entry: { slug, stage, company, role, fit }.
 * fit is pulled from the analysis.md machine block when present (fit_score).
 */
export function listJDs() {
  const out = [];
  for (const slug of listDirNames('jds')) {
    const status = loadYamlMaybe(`jds/${slug}/status.yaml`) || {};
    const analysis = parseMachineBlock(readMaybe(`jds/${slug}/analysis.md`) || '');
    out.push({
      slug,
      stage: status.stage ?? null,
      company: status.company ?? null,
      role: status.role ?? null,
      fit: analysis && typeof analysis.fit_score === 'number' ? analysis.fit_score : null,
    });
  }
  out.sort((a, b) => a.slug.localeCompare(b.slug));
  return out;
}

// --- jobs (discovery) --------------------------------------------------------
//
// Discovered jobs live in jobs/index.yaml (the list) with an optional per-job
// folder jobs/<id>/ holding jd.md (the full posting) and fit.md (ranking vs
// profile). index.yaml is the source of truth for "what did we find"; the fit
// score and pursued-slug get written back onto each entry.

/**
 * Load jobs/index.yaml → array of discovered-job records. Each entry:
 *   { id, title, company, url, source, location, department, updatedAt,
 *     fit_score, pursued_slug, discovered }
 * Missing/!exist/unparseable → []. Only well-formed entries (id+title+url) kept.
 */
export function listJobs() {
  const doc = loadYamlMaybe('jobs/index.yaml');
  const arr = doc && Array.isArray(doc.jobs) ? doc.jobs : [];
  return arr
    .filter((j) => j && typeof j === 'object' && j.id && j.title && j.url)
    .map((j) => ({
      id: String(j.id),
      title: String(j.title),
      company: j.company ?? null,
      url: String(j.url),
      source: j.source ?? null,
      location: j.location ?? null,
      department: j.department ?? null,
      updatedAt: j.updatedAt ?? null,
      fit_score: typeof j.fit_score === 'number' ? j.fit_score : null,
      pursued_slug: j.pursued_slug ?? null,
      discovered: j.discovered ?? null,
    }));
}

/** Read the raw jobs/index.yaml doc (or a {jobs:[]} default) for read-modify-write. */
export function readJobsIndex() {
  const doc = loadYamlMaybe('jobs/index.yaml');
  return doc && Array.isArray(doc.jobs) ? doc : { jobs: [] };
}

/**
 * The last_search metadata block from jobs/index.yaml, or null if never searched.
 * Shape: { at, matched, boardsSearched, boardsFailed, keywords, locations, ... }.
 * Home + Jobs use `at` to show "last fetched X ago" and a stale nudge.
 */
export function readLastSearch() {
  const doc = loadYamlMaybe('jobs/index.yaml');
  const ls = doc && doc.last_search;
  return ls && typeof ls === 'object' ? ls : null;
}

// --- scores ------------------------------------------------------------------

/**
 * List score runs from scores/v{N}.md. Each entry: { resumeVersion, overall }.
 * resumeVersion is taken from the machine block's resume_version, falling back
 * to the filename's N. overall comes from the machine block.
 */
export function listScores() {
  let absDir;
  try {
    absDir = safeResolve('scores');
  } catch {
    return [];
  }
  if (!existsSync(absDir)) return [];
  const out = [];
  let files;
  try {
    files = readdirSync(absDir).filter((f) => /^v\d+\.md$/.test(f));
  } catch {
    return [];
  }
  for (const f of files) {
    const n = Number(/^v(\d+)\.md$/.exec(f)[1]);
    const machine = parseMachineBlock(readMaybe(`scores/${f}`) || '');
    out.push({
      resumeVersion:
        machine && typeof machine.resume_version === 'number' ? machine.resume_version : n,
      overall: machine && typeof machine.overall === 'number' ? machine.overall : null,
    });
  }
  out.sort((a, b) => a.resumeVersion - b.resumeVersion);
  return out;
}

// --- machine block parsing ---------------------------------------------------

/**
 * Extract the single fenced ```yaml machine block from a markdown string and
 * parse it to an object. Returns null when absent or unparseable.
 *
 * Matches an opening fence whose info string starts with `yaml machine`
 * (case-insensitive), e.g. ```yaml machine  — the schema contract in
 * prompts/_shared/schemas.md. Falls back to nothing if the tag differs.
 */
export function parseMachineBlock(markdown) {
  if (typeof markdown !== 'string' || markdown.length === 0) return null;
  // Fence: ``` or ~~~, optional spaces, info string beginning "yaml machine".
  const re = /(^|\n)([`~]{3,})[ \t]*yaml[ \t]+machine[ \t]*\r?\n([\s\S]*?)\r?\n\2[ \t]*(?=\n|$)/i;
  const m = re.exec(markdown);
  if (!m) return null;
  try {
    const obj = yaml.load(m[3]);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

// --- changes.md parsing ------------------------------------------------------

/**
 * Parse a changes.md (the why-diff) into structured entries per schemas.md:
 *   [{ title, before, after, why, source, hasAsk }]
 *
 * Structure expected (loose — we tolerate missing fields):
 *   ### <Title>
 *   - **Before:** ...
 *   - **After:** ...
 *   - **Why:** ...
 *   - **Source:** ...
 *
 * hasAsk is true when the "after" text contains an [[ASK: …]] placeholder.
 */
export function parseChangesMd(markdown) {
  if (typeof markdown !== 'string' || markdown.length === 0) return [];
  const lines = markdown.split(/\r?\n/);

  const entries = [];
  let current = null;

  // Field matcher: `- **Before:** text` (bold label, optional leading bullet).
  // Tolerates a parenthetical after the label, e.g. `**After (needs input):**`.
  const fieldRe = /^\s*[-*]?\s*\*\*(before|after|why|source)\b[^*]*\*\*\s*:?\s*(.*)$/i;
  // Continuation of a multi-line field value (indented, no new header/field).
  const headerRe = /^\s*#{2,6}\s+(.*\S)\s*$/;

  let lastField = null;

  const pushCurrent = () => {
    if (!current) return;
    // Only push entries that carried at least one before/after/why.
    if (current.before || current.after || current.why || current.source) {
      // An [[ASK]] anywhere in the entry means it carries an unfilled gap the
      // dashboard must render as a prompt, never as final resume copy.
      const blob = `${current.before}\n${current.after}\n${current.why}\n${current.source}`;
      current.hasAsk = /\[\[ASK:/i.test(blob);
      entries.push(current);
    }
    current = null;
    lastField = null;
  };

  for (const raw of lines) {
    const headerMatch = headerRe.exec(raw);
    if (headerMatch) {
      // A new section header (### Bullet ...) starts a new entry.
      // Skip a leading "## Changes" / "## Summary" style H2 organizational header
      // only if it produces no fields — handled naturally by pushCurrent().
      pushCurrent();
      const title = headerMatch[1].trim();
      // Ignore pure organizational headers we never want as entries.
      if (/^(summary|changes)$/i.test(title)) {
        current = null;
        continue;
      }
      current = { title, before: '', after: '', why: '', source: '', hasAsk: false };
      continue;
    }

    const fm = fieldRe.exec(raw);
    if (fm && current) {
      lastField = fm[1].toLowerCase();
      current[lastField] = fm[2].trim();
      continue;
    }

    // Continuation line for the last field (wrapped text).
    if (current && lastField && raw.trim() !== '' && !/^\s*[-*]\s+\*\*/.test(raw)) {
      const cont = raw.trim();
      // Don't absorb a new bullet that isn't a known field.
      if (!/^[-*]\s/.test(raw) || cont.length) {
        current[lastField] = (current[lastField] ? current[lastField] + ' ' : '') + cont;
      }
    }
  }
  pushCurrent();
  return entries;
}

// --- tree payload ------------------------------------------------------------

/**
 * Build the GET /api/workspace/tree payload: the version DAG + JD list + scores.
 * Shape matches API.md:
 *   { resumes: [...], jds: [...], scores: [...] }
 */
export function buildTree() {
  return {
    resumes: listResumeVersions(),
    jds: listJDs(),
    scores: listScores(),
    jobs: listJobs(),
    hasProfile: existsSafe('profile.md'),
    lastSearch: readLastSearch(),
  };
}
