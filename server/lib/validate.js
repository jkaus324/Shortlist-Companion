// validate.js — defense-in-depth validation (the CODE layer of anti-fabrication).
//
// This is layer 3 of the source-of-truth boundary (see prompts/_shared/
// anti-fabrication.md): even if a prompt or the model misbehaves, the server
// re-validates structured output before it is written to a workspace file.
//
// Contracts:
//   - score machine block   → prompts/_shared/schemas.md ("score")
//   - analysis machine block → prompts/_shared/schemas.md ("analysis")
//   - rubric                 → rubrics/sde-switcher.yaml
//
// Each validator returns { ok, errors: string[], fixed: <object> } where `fixed`
// is a defensively-clamped copy. `ok` is false when a structural rule cannot be
// repaired (e.g. missing evidence, wrong number of top_fixes). Clamping never
// invents content — it only bounds numbers and recomputes the derived overall.
//
// Dependency: js-yaml (to load the rubric).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The rubrics/ directory holds one <id>.yaml per scoring target. Files whose
// name starts with `_` (e.g. `_generic.yaml`) are internal backbones — used by
// JD-mode scoring, never offered as a selectable role profile.
const RUBRICS_DIR = resolve(__dirname, '..', '..', 'rubrics');
export const DEFAULT_RUBRIC_ID = 'sde-switcher';
export const GENERIC_RUBRIC_ID = '_generic'; // role-agnostic base for JD-target scoring

// Cache parsed rubrics by id (small, stable files — re-parsing per request is waste).
const _rubricById = new Map();

/** Rubric ids are file stems — allow safe chars only, reject traversal. */
export function sanitizeRubricId(id) {
  const v = String(id || '');
  return /^_?[a-z0-9][a-z0-9-]{0,48}$/i.test(v) ? v : null;
}

/**
 * Load and cache a rubric by id → rubrics/<id>.yaml. `null`/empty id falls back
 * to the default (sde-switcher). Honors RUBRIC_PATH only for the default id, to
 * preserve the prior single-rubric override behavior. Throws on unsafe id or
 * missing/invalid file (scoring is meaningless without a rubric).
 */
export function loadRubricById(id) {
  const wanted = id ? sanitizeRubricId(id) : DEFAULT_RUBRIC_ID;
  if (!wanted) throw new Error(`invalid rubric id: ${id}`);
  if (_rubricById.has(wanted)) return _rubricById.get(wanted);
  const p =
    wanted === DEFAULT_RUBRIC_ID && process.env.RUBRIC_PATH
      ? process.env.RUBRIC_PATH
      : resolve(RUBRICS_DIR, `${wanted}.yaml`);
  const obj = readRubric(p);
  _rubricById.set(wanted, obj);
  return obj;
}

/** Back-compat: load the default rubric (or a preloaded path). */
export function loadRubric(rubricPath) {
  if (rubricPath) return readRubric(rubricPath);
  return loadRubricById(DEFAULT_RUBRIC_ID);
}

/**
 * List selectable scoring targets from rubrics/*.yaml (internal `_`-prefixed
 * backbones excluded). Each: { id, label, persona }. Unreadable files are
 * skipped, not fatal — the registry degrades gracefully. `label` prefers
 * meta.label, else a title-cased id.
 */
export function listRubrics() {
  let files;
  try {
    files = readdirSync(RUBRICS_DIR).filter((f) => /\.ya?ml$/i.test(f) && !f.startsWith('_'));
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    const id = f.replace(/\.ya?ml$/i, '');
    try {
      const r = readRubric(resolve(RUBRICS_DIR, f));
      const meta = (r && r.meta) || {};
      out.push({
        id: meta.id || id,
        label: meta.label || titleCaseId(meta.id || id),
        persona: meta.persona || '',
      });
    } catch {
      /* skip unreadable/invalid rubric */
    }
  }
  // Default rubric first, then alphabetical by label.
  out.sort((a, b) =>
    a.id === DEFAULT_RUBRIC_ID ? -1 : b.id === DEFAULT_RUBRIC_ID ? 1 : a.label.localeCompare(b.label),
  );
  return out;
}

/** "data-analyst" → "Data Analyst"; uppercases known acronyms. */
function titleCaseId(id) {
  const ACRONYMS = new Set(['sde', 'ml', 'ai', 'pm', 'qa', 'ux']);
  return String(id)
    .split('-')
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function readRubric(p) {
  if (!existsSync(p)) throw new Error(`rubric not found: ${p}`);
  const obj = yaml.load(readFileSync(p, 'utf8'));
  if (!obj || typeof obj !== 'object') throw new Error(`rubric is not a valid object: ${p}`);
  return obj;
}

// --- helpers -----------------------------------------------------------------

function clamp(n, lo, hi) {
  if (typeof n !== 'number' || Number.isNaN(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

function isNonEmptyString(s) {
  return typeof s === 'string' && s.trim().length > 0;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/** Build id -> {weight, band bounds} maps from a rubric. */
function rubricIndex(rubric) {
  const weights = (rubric && rubric.weights) || {};
  const dims = (rubric && Array.isArray(rubric.dimensions) && rubric.dimensions) || [];
  const scale = (rubric && rubric.meta && rubric.meta.scale) || 10;

  // Per-dimension score bounds: the union of its band ranges, else [0, scale].
  const bounds = {};
  for (const d of dims) {
    if (!d || !d.id) continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of d.bands || []) {
      if (Array.isArray(b.range) && b.range.length === 2) {
        lo = Math.min(lo, b.range[0]);
        hi = Math.max(hi, b.range[1]);
      }
    }
    bounds[d.id] = {
      lo: Number.isFinite(lo) ? lo : 0,
      hi: Number.isFinite(hi) ? hi : scale,
    };
  }
  return { weights, bounds, scale, ids: dims.map((d) => d && d.id).filter(Boolean) };
}

// --- score validation --------------------------------------------------------

/**
 * Validate a `score` machine-block object against the rubric.
 * Rules (schemas.md): every dimension has non-empty evidence; score <= max;
 * score clamped into the rubric band bounds; overall recomputed & clamped from
 * weights; top_fixes length exactly 3.
 *
 * @param {object} obj    the parsed score machine block
 * @param {object} rubric optional preloaded rubric; otherwise loadRubric()
 * @returns {{ok:boolean, errors:string[], fixed:object}}
 */
export function validateScore(obj, rubric) {
  const errors = [];
  const r = rubric || loadRubric();
  const { weights, bounds, scale } = rubricIndex(r);

  if (!obj || typeof obj !== 'object') {
    return { ok: false, errors: ['score object missing or not an object'], fixed: obj ?? null };
  }
  const fixed = deepClone(obj);

  if (fixed.kind && fixed.kind !== 'score') {
    errors.push(`kind should be "score", got "${fixed.kind}"`);
  }

  // dimensions -----------------------------------------------------------------
  if (!Array.isArray(fixed.dimensions) || fixed.dimensions.length === 0) {
    errors.push('dimensions missing or empty');
    fixed.dimensions = Array.isArray(fixed.dimensions) ? fixed.dimensions : [];
  }

  for (const dim of fixed.dimensions) {
    if (!dim || typeof dim !== 'object') {
      errors.push('a dimension entry is not an object');
      continue;
    }
    const id = dim.id || '(unknown)';

    // max defaults to rubric scale; clamp to be positive.
    if (typeof dim.max !== 'number' || dim.max <= 0) {
      dim.max = scale;
    }

    // evidence must be non-empty — the anti-fabrication contract.
    if (!isNonEmptyString(dim.evidence)) {
      errors.push(`dimension "${id}" has empty evidence (anti-fabrication rule)`);
    }

    // score: clamp into [bandLo, min(max, bandHi)].
    const b = bounds[id] || { lo: 0, hi: dim.max };
    const hi = Math.min(dim.max, b.hi);
    const before = dim.score;
    dim.score = clamp(dim.score, b.lo, hi);
    if (typeof before === 'number' && before > dim.max) {
      errors.push(`dimension "${id}" score ${before} exceeded max ${dim.max} (clamped to ${dim.score})`);
    }
  }

  // overall: recompute from weights over the (clamped) dimension scores. Only
  // dimensions that have a weight contribute; result rounded and clamped to
  // [0, scale]. This overrides whatever the model claimed.
  const byId = {};
  for (const d of fixed.dimensions) if (d && d.id) byId[d.id] = d;
  let weightSum = 0;
  let acc = 0;
  for (const [id, w] of Object.entries(weights)) {
    const d = byId[id];
    if (d && typeof d.score === 'number' && typeof w === 'number') {
      acc += d.score * w;
      weightSum += w;
    }
  }
  if (weightSum > 0) {
    const recomputed = clamp(Math.round(acc / (weightSum || 1)), 0, scale);
    if (fixed.overall !== recomputed) {
      // Not an error — recomputation is authoritative — but note when it drifts.
      if (typeof fixed.overall === 'number' && Math.abs(fixed.overall - recomputed) >= 1) {
        errors.push(`overall ${fixed.overall} recomputed from weights to ${recomputed}`);
      }
    }
    fixed.overall = recomputed;
  } else {
    fixed.overall = clamp(fixed.overall, 0, scale);
  }

  // top_fixes: must be exactly 3.
  if (!Array.isArray(fixed.top_fixes) || fixed.top_fixes.length !== 3) {
    errors.push(`top_fixes must have exactly 3 entries (got ${Array.isArray(fixed.top_fixes) ? fixed.top_fixes.length : 'none'})`);
  }

  // red_flags may be empty but must be an array if present.
  if (fixed.red_flags != null && !Array.isArray(fixed.red_flags)) {
    errors.push('red_flags must be an array when present');
    fixed.red_flags = [];
  }

  return { ok: errors.length === 0, errors, fixed };
}

// --- analysis validation -----------------------------------------------------

const MUST_HAVE_STATUSES = new Set(['met', 'partial', 'missing']);

/**
 * Validate a `tailor` analysis machine block (schemas.md "analysis").
 * Rules: fit_score in 0-10 (clamped); every must_have status in
 * {met, partial, missing}; must_haves/missing_signals/gaps_to_close are arrays.
 *
 * @param {object} obj the parsed analysis machine block
 * @returns {{ok:boolean, errors:string[], fixed:object}}
 */
export function validateAnalysis(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') {
    return { ok: false, errors: ['analysis object missing or not an object'], fixed: obj ?? null };
  }
  const fixed = deepClone(obj);

  if (fixed.kind && fixed.kind !== 'analysis') {
    errors.push(`kind should be "analysis", got "${fixed.kind}"`);
  }

  // fit_score 0-10 (clamped, rounded).
  if (typeof fixed.fit_score !== 'number' || Number.isNaN(fixed.fit_score)) {
    errors.push('fit_score missing or not a number');
    fixed.fit_score = 0;
  } else {
    const clamped = clamp(Math.round(fixed.fit_score), 0, 10);
    if (clamped !== fixed.fit_score) {
      errors.push(`fit_score ${fixed.fit_score} out of range (clamped to ${clamped})`);
      fixed.fit_score = clamped;
    }
  }

  // must_haves ------------------------------------------------------------------
  if (!Array.isArray(fixed.must_haves)) {
    if (fixed.must_haves != null) errors.push('must_haves must be an array');
    fixed.must_haves = [];
  }
  for (const mh of fixed.must_haves) {
    if (!mh || typeof mh !== 'object') {
      errors.push('a must_have entry is not an object');
      continue;
    }
    if (!isNonEmptyString(mh.requirement)) {
      errors.push('a must_have entry has an empty requirement');
    }
    if (!MUST_HAVE_STATUSES.has(mh.status)) {
      errors.push(`must_have "${mh.requirement || '(unknown)'}" has invalid status "${mh.status}" (allowed: met|partial|missing)`);
    }
    // evidence must be present for met/partial (anti-fabrication); missing may omit.
    if ((mh.status === 'met' || mh.status === 'partial') && !isNonEmptyString(mh.evidence)) {
      errors.push(`must_have "${mh.requirement || '(unknown)'}" is ${mh.status} but has no evidence`);
    }
  }

  // missing_signals / gaps_to_close: arrays when present.
  for (const key of ['missing_signals', 'gaps_to_close']) {
    if (fixed[key] != null && !Array.isArray(fixed[key])) {
      errors.push(`${key} must be an array when present`);
      fixed[key] = [];
    }
  }

  return { ok: errors.length === 0, errors, fixed };
}

// --- fit validation ----------------------------------------------------------

const RECOMMEND_VALUES = new Set(['pursue', 'maybe', 'skip']);
const SENIORITY_VALUES = new Set(['on-target', 'stretch', 'out-of-range']);

/**
 * Validate a `fit` machine block (schemas.md "fit").
 * Rules: fit_score 0-10 (clamped); recommend in {pursue,maybe,skip};
 * seniority_alignment in the allowed set; must_haves statuses valid with
 * evidence for met/partial; blockers is an array. A hard blocker with a
 * non-skip recommend is flagged (the model should skip on any hard blocker).
 *
 * @param {object} obj the parsed fit machine block
 * @returns {{ok:boolean, errors:string[], fixed:object}}
 */
export function validateFit(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') {
    return { ok: false, errors: ['fit object missing or not an object'], fixed: obj ?? null };
  }
  const fixed = deepClone(obj);

  if (fixed.kind && fixed.kind !== 'fit') {
    errors.push(`kind should be "fit", got "${fixed.kind}"`);
  }

  // fit_score 0-10 (clamped, rounded).
  if (typeof fixed.fit_score !== 'number' || Number.isNaN(fixed.fit_score)) {
    errors.push('fit_score missing or not a number');
    fixed.fit_score = 0;
  } else {
    const clamped = clamp(Math.round(fixed.fit_score), 0, 10);
    if (clamped !== fixed.fit_score) {
      errors.push(`fit_score ${fixed.fit_score} out of range (clamped to ${clamped})`);
      fixed.fit_score = clamped;
    }
  }

  if (!RECOMMEND_VALUES.has(fixed.recommend)) {
    errors.push(`recommend must be one of pursue|maybe|skip (got "${fixed.recommend}")`);
  }
  if (fixed.seniority_alignment != null && !SENIORITY_VALUES.has(fixed.seniority_alignment)) {
    errors.push(`seniority_alignment must be on-target|stretch|out-of-range (got "${fixed.seniority_alignment}")`);
  }

  // must_haves ------------------------------------------------------------------
  if (!Array.isArray(fixed.must_haves)) {
    if (fixed.must_haves != null) errors.push('must_haves must be an array');
    fixed.must_haves = [];
  }
  for (const mh of fixed.must_haves) {
    if (!mh || typeof mh !== 'object') {
      errors.push('a must_have entry is not an object');
      continue;
    }
    if (!MUST_HAVE_STATUSES.has(mh.status)) {
      errors.push(`must_have "${mh.requirement || '(unknown)'}" has invalid status "${mh.status}"`);
    }
    if ((mh.status === 'met' || mh.status === 'partial') && !isNonEmptyString(mh.evidence)) {
      errors.push(`must_have "${mh.requirement || '(unknown)'}" is ${mh.status} but has no evidence`);
    }
  }

  // blockers: array when present.
  if (fixed.blockers != null && !Array.isArray(fixed.blockers)) {
    errors.push('blockers must be an array when present');
    fixed.blockers = [];
  }
  // Consistency: a hard blocker should force recommend: skip.
  if (Array.isArray(fixed.blockers) && fixed.blockers.length > 0 && fixed.recommend !== 'skip') {
    errors.push(`has ${fixed.blockers.length} blocker(s) but recommend is "${fixed.recommend}" (expected skip)`);
  }

  return { ok: errors.length === 0, errors, fixed };
}
