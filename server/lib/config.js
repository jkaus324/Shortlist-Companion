// config.js — read/write the user's customization files under data/.
//
// These are the "make it yours" files, checked into the repo (NOT under
// workspace/, which is per-user generated content):
//   - data/job-boards.yaml  — the curated company ATS boards discovery searches
//   - data/preferences.yaml — default search keywords/locations + default rubric
//
// Everything here is confined to REPO_ROOT/data: paths are resolved and then
// verified to still live inside that directory, so traversal is impossible.
// Writes preserve YAML but not comments (js-yaml limitation) — acceptable for
// UI-managed config; the header comments are re-stamped on write.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const DATA_DIR = resolve(REPO_ROOT, 'data');

// Providers the search framework supports (must match scripts/search-jobs.mjs
// PROVIDERS). `amazon` is a proprietary-API adapter, not an ATS.
const VALID_PROVIDERS = new Set(['greenhouse', 'lever', 'ashby', 'amazon']);

/** Resolve a filename inside data/, guaranteeing containment. */
function dataPath(name) {
  if (typeof name !== 'string' || !/^[\w.-]+\.ya?ml$/.test(name)) {
    throw new Error(`invalid config filename: ${name}`);
  }
  const abs = resolve(DATA_DIR, name);
  const rel = abs.slice(DATA_DIR.length);
  if (!abs.startsWith(DATA_DIR + sep)) throw new Error(`path escapes data/: ${name}`);
  return abs;
}

function loadYaml(name) {
  const p = dataPath(name);
  if (!existsSync(p)) return null;
  try {
    const obj = yaml.load(readFileSync(p, 'utf8'));
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function saveYaml(name, obj, header = '') {
  const p = dataPath(name);
  mkdirSync(dirname(p), { recursive: true });
  const body = yaml.dump(obj, { lineWidth: 100, noRefs: true });
  writeFileSync(p, (header ? header.trimEnd() + '\n\n' : '') + body, 'utf8');
  return name;
}

// --- job boards ---------------------------------------------------------------

const BOARDS_HEADER = `# job-boards.yaml — the seed list of company ATS boards to search.
#
# The public ATS APIs (Greenhouse / Lever / Ashby) are PER-COMPANY boards, not a
# cross-company search engine, so "search for jobs" means iterating this curated
# list. Add the companies you'd actually work at.
#
# HOW TO FIND A COMPANY'S TOKEN:
#   greenhouse → boards.greenhouse.io/<TOKEN>   (e.g. "stripe")
#   lever      → jobs.lever.co/<TOKEN>          (e.g. "spotify")
#   ashby      → jobs.ashbyhq.com/<TOKEN>       (e.g. "ramp")
#
# Managed from the dashboard Settings tab; hand-edits are equally fine.`;

/**
 * Read the curated company catalog → [{ name, provider, token, category }].
 * This is the pick-list the UI shows; selecting entries copies them into
 * job-boards.yaml. Read-only, ships with the repo.
 */
export function readCatalog() {
  const doc = loadYaml('company-catalog.yaml');
  const arr = doc && Array.isArray(doc.companies) ? doc.companies : [];
  return arr
    .filter((c) => c && VALID_PROVIDERS.has(c.provider) && typeof c.token === 'string' && c.token && c.name)
    .map((c) => ({
      name: String(c.name),
      provider: c.provider,
      token: String(c.token).trim(),
      category: c.category ? String(c.category) : 'Other',
    }));
}

/** Read the board list → [{ provider, token, company }]. */
export function readBoards() {
  const doc = loadYaml('job-boards.yaml');
  const arr = doc && Array.isArray(doc.boards) ? doc.boards : [];
  return arr
    .filter((b) => b && VALID_PROVIDERS.has(b.provider) && typeof b.token === 'string' && b.token)
    .map((b) => ({ provider: b.provider, token: String(b.token).trim(), company: b.company ? String(b.company) : b.token }));
}

/**
 * Replace the whole board list. Validates each entry; dedupes by
 * provider+token; throws on a structurally-bad payload so the route 400s.
 */
export function writeBoards(boards) {
  if (!Array.isArray(boards)) throw new Error('boards must be an array');
  const seen = new Set();
  const clean = [];
  for (const b of boards) {
    if (!b || typeof b !== 'object') throw new Error('each board must be an object');
    const provider = String(b.provider || '').toLowerCase();
    if (!VALID_PROVIDERS.has(provider)) {
      throw new Error(`invalid provider "${b.provider}" (allowed: greenhouse, lever, ashby)`);
    }
    const token = String(b.token || '').trim();
    if (!/^[\w.-]{1,60}$/.test(token)) throw new Error(`invalid token "${b.token}"`);
    const key = `${provider}:${token}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ provider, token, company: b.company ? String(b.company).slice(0, 80) : token });
  }
  saveYaml('job-boards.yaml', { boards: clean }, BOARDS_HEADER);
  return clean;
}

// --- preferences --------------------------------------------------------------

const PREFS_HEADER = `# preferences.yaml — your defaults for the dashboard.
#
# search:        default keywords/locations pre-filled on the Jobs search form.
# default_rubric: which rubrics/<id>.yaml the Score tab selects by default.
#
# Managed from the dashboard Settings tab.`;

const DEFAULT_PREFS = {
  search: { keywords: ['backend', 'software engineer'], locations: ['remote'] },
  default_rubric: 'sde-switcher',
};

/** Read preferences, filling defaults for any missing field. */
export function readPreferences() {
  const doc = loadYaml('preferences.yaml') || {};
  const search = (doc.search && typeof doc.search === 'object') ? doc.search : {};
  return {
    search: {
      keywords: Array.isArray(search.keywords) ? search.keywords.map(String) : DEFAULT_PREFS.search.keywords,
      locations: Array.isArray(search.locations) ? search.locations.map(String) : DEFAULT_PREFS.search.locations,
    },
    default_rubric: typeof doc.default_rubric === 'string' ? doc.default_rubric : DEFAULT_PREFS.default_rubric,
  };
}

/**
 * Merge + persist preferences. `patch` may set search.keywords, search.locations,
 * and/or default_rubric; unspecified fields keep their current value.
 * default_rubric is sanitized against a safe id shape (validated against real
 * rubrics at the route layer).
 */
export function writePreferences(patch) {
  if (!patch || typeof patch !== 'object') throw new Error('preferences payload must be an object');
  const cur = readPreferences();
  const next = { search: { ...cur.search }, default_rubric: cur.default_rubric };

  if (patch.search && typeof patch.search === 'object') {
    if (Array.isArray(patch.search.keywords)) {
      next.search.keywords = patch.search.keywords.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    }
    if (Array.isArray(patch.search.locations)) {
      next.search.locations = patch.search.locations.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    }
  }
  if (typeof patch.default_rubric === 'string') {
    const id = patch.default_rubric.trim();
    if (!/^_?[a-z0-9][a-z0-9-]{0,48}$/i.test(id)) throw new Error(`invalid default_rubric "${patch.default_rubric}"`);
    next.default_rubric = id;
  }
  saveYaml('preferences.yaml', next, PREFS_HEADER);
  return next;
}
