// market.js — read/validate the mined market profiles under data/market/.
//
// A market profile (data/market/<roleId>.yaml) is the output of the mine-jds
// action: what a role actually demands, mined from real ATS postings, with
// frequencies + example phrasings. It feeds three places:
//   1. rubric calibration (a human/agent tunes rubrics/<roleId>.yaml against it),
//   2. JD-mode scoring (the scorer cross-references it for market context),
//   3. the "what this role wants" UI view.
//
// Everything here is read-side + confined to data/market/. Writes are done by
// the model (mine-jds), then re-read + shape-checked here before we trust them.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MARKET_DIR = resolve(__dirname, '..', '..', 'data', 'market');

/** Role ids are file stems — safe chars only, reject traversal. */
export function sanitizeRoleId(id) {
  const v = String(id || '');
  return /^_?[a-z0-9][a-z0-9-]{0,48}$/i.test(v) ? v : null;
}

function marketPath(roleId) {
  const id = sanitizeRoleId(roleId);
  if (!id) return null;
  const abs = resolve(MARKET_DIR, `${id}.yaml`);
  if (!abs.startsWith(MARKET_DIR + sep)) return null;
  return abs;
}

/**
 * Read + lightly-validate a market profile. Returns the parsed object with a
 * normalized `requirements` array, or null if missing/unparseable/too-thin.
 * Validation is forgiving on optional fields but enforces the load-bearing
 * shape: a mined block and a requirements array with names + numeric pct.
 */
export function readMarketProfile(roleId) {
  const p = marketPath(roleId);
  if (!p || !existsSync(p)) return null;
  let obj;
  try {
    obj = yaml.load(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;

  const reqs = Array.isArray(obj.requirements) ? obj.requirements : [];
  const clean = reqs
    .filter((r) => r && typeof r === 'object' && r.name)
    .map((r) => ({
      name: String(r.name),
      kind: typeof r.kind === 'string' ? r.kind : 'skill',
      frequency: Number.isFinite(r.frequency) ? r.frequency : null,
      pct: clampPct(r.pct),
      tier: ['table-stakes', 'common', 'differentiator'].includes(r.tier) ? r.tier : tierFromPct(clampPct(r.pct)),
      variants: Array.isArray(r.variants) ? r.variants.map(String) : [],
      example: typeof r.example === 'string' ? r.example : '',
    }))
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));

  // Too thin to be a real profile.
  if (!clean.length && !obj.mined) return null;

  return {
    role: typeof obj.role === 'string' ? obj.role : roleId,
    role_id: sanitizeRoleId(obj.role_id) || sanitizeRoleId(roleId),
    mined: obj.mined && typeof obj.mined === 'object' ? obj.mined : null,
    seniority: obj.seniority && typeof obj.seniority === 'object' ? obj.seniority : null,
    requirements: clean,
    table_stakes: deriveNames(obj.table_stakes, clean, 'table-stakes'),
    differentiators: deriveNames(obj.differentiators, clean, 'differentiator'),
    missing_from_resume_hints: Array.isArray(obj.missing_from_resume_hints)
      ? obj.missing_from_resume_hints.map(String)
      : [],
  };
}

/** List available market profiles → [{ roleId, role, postingsAnalyzed, minedAt }]. */
export function listMarketProfiles() {
  let files;
  try {
    files = readdirSync(MARKET_DIR).filter((f) => /\.ya?ml$/i.test(f) && !f.startsWith('_'));
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    const roleId = f.replace(/\.ya?ml$/i, '');
    const p = readMarketProfile(roleId);
    if (!p) continue;
    out.push({
      roleId: p.role_id || roleId,
      role: p.role,
      postingsAnalyzed: p.mined?.postings_analyzed ?? null,
      requirements: p.requirements.length,
    });
  }
  return out.sort((a, b) => a.role.localeCompare(b.role));
}

/**
 * A compact, prompt-ready summary of a role's market profile for the scorer to
 * cross-reference in JD mode. Returns '' if there's no profile — the scorer then
 * just uses the pasted JD (graceful degradation).
 */
export function marketContextFor(roleId) {
  const p = readMarketProfile(roleId);
  if (!p || !p.requirements.length) return '';
  const lines = [`Market context for ${p.role} (from ${p.mined?.postings_analyzed ?? '?'} real postings):`];
  const top = p.requirements.slice(0, 12);
  for (const r of top) {
    lines.push(`- ${r.name} — in ${r.pct ?? '?'}% of postings (${r.tier})`);
  }
  if (p.seniority?.typical_years) lines.push(`Typical seniority: ${p.seniority.typical_years} yrs.`);
  return lines.join('\n');
}

// --- helpers -----------------------------------------------------------------

function clampPct(n) {
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function tierFromPct(pct) {
  if (pct == null) return 'common';
  if (pct >= 60) return 'table-stakes';
  if (pct >= 30) return 'common';
  return 'differentiator';
}

/** Use the model's explicit list if present+valid, else derive from tiers. */
function deriveNames(explicit, cleanReqs, tier) {
  if (Array.isArray(explicit) && explicit.length) return explicit.map(String);
  return cleanReqs.filter((r) => r.tier === tier).map((r) => r.name);
}
