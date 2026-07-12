// profiles.js — multi-profile (multi-person) support.
//
// Each profile is a fully isolated workspace: its own resumes/, scores/, jds/,
// jobs/, profile.md, exports/. Profiles live under workspace/profiles/<id>/.
// A tiny registry (workspace/profiles.json) tracks the list + the active id.
//
// The whole app re-scopes to the active profile because resolveWorkspace() (in
// workspace.js) returns getActiveProfileDir() — so every existing read/write
// funnels into the active profile's dir with ZERO per-action changes.
//
// App-level config (data/job-boards.yaml, preferences, rubrics, data/market/*)
// is intentionally NOT per-profile — it's shared tooling, not personal content.

import {
  existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync, rmSync, statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The root that CONTAINS profiles. Honors WORKSPACE_DIR (same as the old single
// workspace root) so existing deployments/tests keep pointing at the same place.
function workspaceRoot() {
  const fromEnv = process.env.WORKSPACE_DIR;
  return fromEnv ? resolve(process.cwd(), fromEnv) : resolve(__dirname, '..', '..', 'workspace');
}

const PROFILES_SUBDIR = 'profiles';
const REGISTRY_FILE = 'profiles.json';
const DEFAULT_ID = 'default';
const DEFAULT_NAME = 'My resume';

// The per-profile content dirs/files we migrate + isolate.
const CONTENT_ENTRIES = ['resumes', 'scores', 'jds', 'jobs', 'exports', 'profile.md', 'README.md'];

function profilesDir() { return join(workspaceRoot(), PROFILES_SUBDIR); }
function registryPath() { return join(workspaceRoot(), REGISTRY_FILE); }

/** Safe profile id: lowercase-ish slug, no traversal. */
export function sanitizeProfileId(id) {
  const v = String(id || '');
  return /^[a-z0-9][a-z0-9-]{0,48}$/i.test(v) ? v : null;
}

function slugify(name) {
  return String(name || '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profile';
}

function readRegistry() {
  try {
    const obj = JSON.parse(readFileSync(registryPath(), 'utf8'));
    if (obj && Array.isArray(obj.profiles)) return obj;
  } catch { /* fall through to bootstrap */ }
  return null;
}

function writeRegistry(reg) {
  mkdirSync(workspaceRoot(), { recursive: true });
  writeFileSync(registryPath(), JSON.stringify(reg, null, 2));
  return reg;
}

/**
 * Ensure the profiles system is initialized. On first run this MIGRATES any
 * existing single-workspace content (resumes/ etc. sitting directly under
 * workspace/) into profiles/default/, then records the registry. Idempotent.
 */
export function ensureInitialized() {
  const existing = readRegistry();
  if (existing) return existing;

  const root = workspaceRoot();
  mkdirSync(profilesDir(), { recursive: true });
  const defaultDir = join(profilesDir(), DEFAULT_ID);
  mkdirSync(defaultDir, { recursive: true });

  // Migrate legacy top-level content into profiles/default/ (move, don't copy).
  for (const entry of CONTENT_ENTRIES) {
    const from = join(root, entry);
    const to = join(defaultDir, entry);
    if (existsSync(from) && !existsSync(to)) {
      try { renameSync(from, to); } catch { /* best-effort; leave as-is on failure */ }
    }
  }

  return writeRegistry({
    active: DEFAULT_ID,
    profiles: [{ id: DEFAULT_ID, name: DEFAULT_NAME, created: nowISO() }],
  });
}

// Date.now via a plain call is fine here (server runtime, not a workflow script).
function nowISO() { try { return new Date().toISOString(); } catch { return ''; } }

/** The active profile's content directory — what resolveWorkspace() returns. */
export function getActiveProfileDir() {
  const reg = ensureInitialized();
  const id = sanitizeProfileId(reg.active) && reg.profiles.some((p) => p.id === reg.active)
    ? reg.active
    : (reg.profiles[0]?.id || DEFAULT_ID);
  const dir = join(profilesDir(), id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** List profiles with light stats for the switcher. */
export function listProfiles() {
  const reg = ensureInitialized();
  return {
    active: reg.active,
    profiles: reg.profiles.map((p) => ({ ...p, stats: profileStats(p.id) })),
  };
}

/** Count resume versions + whether a score/profile exist, for switcher chips. */
function profileStats(id) {
  const dir = join(profilesDir(), id);
  let resumes = 0;
  try {
    resumes = readdirSync(join(dir, 'resumes'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^v\d+$/.test(d.name)).length;
  } catch { /* none */ }
  const hasProfile = existsSync(join(dir, 'profile.md'));
  let scored = false;
  try { scored = readdirSync(join(dir, 'scores')).some((f) => /^v\d+\.md$/.test(f)); } catch { /* none */ }
  return { resumes, hasProfile, scored };
}

/** Create a new profile. Returns the created record (does NOT switch to it). */
export function createProfile(name) {
  const reg = ensureInitialized();
  const clean = String(name || '').trim().slice(0, 60) || 'New person';
  // Unique id from the name.
  let base = slugify(clean);
  let id = base;
  let n = 2;
  const taken = new Set(reg.profiles.map((p) => p.id));
  while (taken.has(id)) id = `${base}-${n++}`;
  mkdirSync(join(profilesDir(), id), { recursive: true });
  const rec = { id, name: clean, created: nowISO() };
  reg.profiles.push(rec);
  writeRegistry(reg);
  return rec;
}

/** Switch the active profile. Throws on unknown id. */
export function setActiveProfile(id) {
  const reg = ensureInitialized();
  const clean = sanitizeProfileId(id);
  if (!clean || !reg.profiles.some((p) => p.id === clean)) {
    throw new Error(`unknown profile: ${id}`);
  }
  reg.active = clean;
  writeRegistry(reg);
  return { active: clean };
}

/** Rename a profile (name only; id is stable). */
export function renameProfile(id, name) {
  const reg = ensureInitialized();
  const p = reg.profiles.find((x) => x.id === sanitizeProfileId(id));
  if (!p) throw new Error(`unknown profile: ${id}`);
  p.name = String(name || '').trim().slice(0, 60) || p.name;
  writeRegistry(reg);
  return p;
}

/**
 * Delete a profile and its content. Refuses to delete the last remaining
 * profile. If the active one is deleted, active falls back to the first left.
 */
export function deleteProfile(id) {
  const reg = ensureInitialized();
  const clean = sanitizeProfileId(id);
  if (!clean || !reg.profiles.some((p) => p.id === clean)) throw new Error(`unknown profile: ${id}`);
  if (reg.profiles.length <= 1) throw new Error('cannot delete the only profile');

  reg.profiles = reg.profiles.filter((p) => p.id !== clean);
  if (reg.active === clean) reg.active = reg.profiles[0].id;
  writeRegistry(reg);

  // Remove the content dir (best-effort; registry is already consistent).
  try {
    const dir = join(profilesDir(), clean);
    if (existsSync(dir) && statSync(dir).isDirectory()) rmSync(dir, { recursive: true, force: true });
  } catch { /* ignore */ }
  return { active: reg.active };
}
