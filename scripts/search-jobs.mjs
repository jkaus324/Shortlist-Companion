#!/usr/bin/env node
// search-jobs.mjs — the SECOND (and only other) networked script, allowlisted
// in check-egress.mjs alongside fetch-jd.mjs.
//
// Usage:
//   node scripts/search-jobs.mjs '<json-query>'
//   node scripts/search-jobs.mjs --keywords "backend,java" --locations "remote,bangalore" --limit 40
//
//   Query fields (all optional):
//     keywords  string[]  — title must contain ANY of these (case-insensitive).
//                            Empty ⇒ no keyword filter.
//     locations string[]  — location must contain ANY (case-insensitive).
//                            "remote" also matches remote-friendly postings.
//     limit     number    — max jobs to return (default 60).
//     boardsFile string   — path to the seed YAML (default data/job-boards.yaml).
//
//   Prints ONE JSON object to stdout: { jobs: [...], meta: {...} }. Each job:
//     { id, title, company, url, source, location, department, updatedAt }
//   On total failure prints a message to stderr and exits 1; partial failures
//   (one dead board) are collected in meta.errors and DO NOT fail the run.
//
// SECURITY POSTURE (this file, like fetch-jd.mjs, is a hole in the privacy wall
// so it is paranoid):
//   * It talks to EXACTLY three hostnames — the public ATS APIs. Any other host
//     is refused. There is no user-supplied URL surface here at all: URLs are
//     built from the (provider, token) pairs in the curated seed file.
//   * Only https, 12s per-request timeout, 5MB cap, desktop UA, no redirects
//     followed to off-allowlist hosts.
//   * We send only the query the user typed. No resume, no PII — discovery reads
//     public listings; nothing about the candidate leaves the machine here.
//
// Dependency: js-yaml (already a server dependency) to read the seed list.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 5 * 1024 * 1024; // 5MB per board response
const DEFAULT_LIMIT = 60;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// --- per-provider adapters (the pluggable source framework) ------------------
//
// Each adapter is a self-contained source: its `host` (added to the network
// allowlist automatically), a `url(token, withContent)` builder, and a
// `normalize(json, board, withContent)` that maps the source's JSON into our
// common job shape { id, title, company, url, source, location, department,
// updatedAt, [description] }. Adding a company source = adding ONE entry here.
//
// Two source *kinds*:
//   - ATS boards (greenhouse/lever/ashby): return ALL of a company's jobs; we
//     keyword/location-filter client-side. `token` = the board slug.
//   - Big-company APIs (amazon, …): keyword-filter SERVER-side, so their `url`
//     takes the query. `serverFiltered: true` tells the pipeline not to also
//     require a title keyword match locally. These are more fragile than ATS
//     (proprietary endpoints can change) — documented per adapter.

const PROVIDERS = {
  greenhouse: {
    host: 'boards-api.greenhouse.io',
    // content=true returns the JD body inline (HTML-escaped) on the SAME
    // allowlisted endpoint — no extra host. We ask for it only when mining.
    url: (token, withContent) =>
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=${withContent ? 'true' : 'false'}`,
    normalize: (json, board, withContent) => {
      const arr = Array.isArray(json?.jobs) ? json.jobs : [];
      return arr.map((j) => ({
        id: idFor('greenhouse', board.token, j.id),
        title: str(j.title),
        company: board.company || board.token,
        url: str(j.absolute_url),
        source: 'greenhouse',
        location: str(j.location?.name),
        department: str(j.departments?.[0]?.name),
        updatedAt: str(j.updated_at),
        ...(withContent ? { description: htmlToText(str(j.content)) } : {}),
      }));
    },
  },

  lever: {
    host: 'api.lever.co',
    url: (token) =>
      `https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json&limit=200`,
    normalize: (json, board, withContent) => {
      const arr = Array.isArray(json) ? json : [];
      return arr.map((j) => ({
        id: idFor('lever', board.token, j.id),
        title: str(j.text),
        company: board.company || board.token,
        url: str(j.hostedUrl || j.applyUrl),
        source: 'lever',
        location: str(j.categories?.location),
        department: str(j.categories?.team || j.categories?.department),
        updatedAt: j.createdAt ? new Date(j.createdAt).toISOString() : '',
        // Lever always ships descriptionPlain + lists (requirements) in mode=json.
        ...(withContent ? { description: leverText(j) } : {}),
      }));
    },
  },

  ashby: {
    host: 'api.ashbyhq.com',
    url: (token) =>
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}`,
    normalize: (json, board, withContent) => {
      const arr = Array.isArray(json?.jobs) ? json.jobs : [];
      return arr.map((j) => ({
        id: idFor('ashby', board.token, j.id),
        title: str(j.title),
        company: board.company || board.token,
        url: str(j.jobUrl || j.applyUrl),
        source: 'ashby',
        location: str(j.location || j.locationName),
        department: str(j.department || j.team),
        updatedAt: str(j.publishedAt || j.updatedAt),
        ...(withContent ? { description: str(j.descriptionPlain) || htmlToText(str(j.descriptionHtml)) } : {}),
      }));
    },
  },

  // Amazon — its own public jobs API (NOT an ATS). Keyword-filters server-side,
  // so `url` takes the query and we set serverFiltered. The `token` is unused
  // (there's one Amazon), but kept for shape uniformity ("amazon"). More fragile
  // than ATS: this is a proprietary endpoint that Amazon can change.
  amazon: {
    host: 'www.amazon.jobs',
    serverFiltered: true,
    url: (_token, _withContent, query) => {
      const q = (query?.keywords || []).join(' ') || 'software engineer';
      const loc = (query?.locations || [])[0] || '';
      const params = new URLSearchParams({ result_limit: '100', base_query: q });
      if (loc && loc !== 'remote') params.set('normalized_location', loc);
      return `https://www.amazon.jobs/en/search.json?${params.toString()}`;
    },
    normalize: (json, board, withContent) => {
      const arr = Array.isArray(json?.jobs) ? json.jobs : [];
      return arr.map((j) => ({
        id: idFor('amazon', 'amazon', j.id || j.id_icims || j.job_path),
        title: str(j.title),
        company: board.company || 'Amazon',
        url: j.job_path ? `https://www.amazon.jobs${j.job_path}` : str(j.url_next_step),
        source: 'amazon',
        location: str(j.normalized_location || j.location),
        department: str(j.business_category || j.job_category),
        updatedAt: str(j.updated_time || j.posted_date),
        ...(withContent
          ? { description: [str(j.description_short), str(j.description), str(j.basic_qualifications), str(j.preferred_qualifications)].filter(Boolean).join('\n\n').slice(0, 12_000) }
          : {}),
      }));
    },
  },
};

// The network allowlist is DERIVED from the registered adapters — a source can
// only ever reach its own declared host. Adding an adapter adds its host; there
// is no separate list to forget to update.
const ALLOWED_HOSTS = new Set(Object.values(PROVIDERS).map((p) => p.host));

/** Flatten Lever's descriptionPlain + list sections (requirements etc.) to text. */
function leverText(j) {
  const parts = [str(j.descriptionPlain)];
  for (const l of Array.isArray(j.lists) ? j.lists : []) {
    if (l?.text) parts.push(str(l.text));
    // list content is an HTML <li> blob
    if (l?.content) parts.push(htmlToText(str(l.content)));
  }
  if (j.additionalPlain) parts.push(str(j.additionalPlain));
  return parts.filter(Boolean).join('\n').slice(0, 12_000);
}

/**
 * Cheap HTML→text for JD bodies (no dep). Greenhouse returns ENTITY-ESCAPED
 * HTML (`&lt;div&gt;`), so we must decode entities FIRST, then strip tags —
 * otherwise decoded `<div>` tags survive the tag strip. Ashby ships real HTML;
 * decoding-first is harmless there.
 */
function htmlToText(html) {
  if (!html) return '';
  const decoded = html
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&'); // amp LAST so "&amp;lt;" → "&lt;" → not re-decoded
  return decoded
    .replace(/<\s*(br|\/p|\/li|\/div|\/h[1-6]|\/tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12_000);
}

function str(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
}

/** Stable, folder-safe job id: <source>-<token>-<slug-of-provider-id>. */
function idFor(source, token, providerId) {
  const raw = `${source}-${token}-${providerId}`;
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

// --- fetching (host-locked, no off-allowlist redirects) ----------------------

async function fetchJson(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error(`non-https URL refused: ${url}`);
  if (!ALLOWED_HOSTS.has(u.hostname)) {
    throw new Error(`host not on the ATS allowlist: ${u.hostname}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(u.href, {
      method: 'GET',
      // Do NOT auto-follow: a redirect could aim off-allowlist. We only accept
      // 2xx directly from the ATS host; anything else is a failure for that board.
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`unexpected redirect (${res.status}) from ${u.hostname}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

    const text = await readCapped(res);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('response was not valid JSON');
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Read a response body with a hard byte cap. */
async function readCapped(res) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) throw new Error('response exceeded size cap');
    return new TextDecoder('utf-8').decode(buf);
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error('response exceeded size cap');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  return new TextDecoder('utf-8').decode(merged);
}

// --- filtering ---------------------------------------------------------------

function matchesKeywords(title, keywords) {
  if (!keywords.length) return true;
  const t = title.toLowerCase();
  return keywords.some((k) => k && t.includes(k));
}

function matchesLocation(location, locations) {
  if (!locations.length) return true;
  const l = location.toLowerCase();
  return locations.some((loc) => {
    if (!loc) return false;
    if (loc === 'remote') return /remote|anywhere|distributed/.test(l);
    return l.includes(loc);
  });
}

// --- query parsing -----------------------------------------------------------

function parseArgs(argv) {
  // Two forms: a single JSON blob, or --flag value pairs.
  const first = argv[0];
  if (first && (first.trim().startsWith('{') || first.trim().startsWith('['))) {
    try {
      const q = JSON.parse(first);
      return normalizeQuery(q);
    } catch {
      throw new Error('first argument looked like JSON but did not parse');
    }
  }
  const q = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const val = argv[i + 1];
    if (!flag || !flag.startsWith('--')) continue;
    const key = flag.slice(2);
    if (key === 'keywords' || key === 'locations') q[key] = splitList(val);
    else if (key === 'limit') q.limit = Number(val);
    else if (key === 'boardsFile') q.boardsFile = val;
    else if (key === 'withContent') { q.withContent = val !== 'false'; i -= 1; } // boolean flag
  }
  return normalizeQuery(q);
}

function splitList(v) {
  if (Array.isArray(v)) return v;
  return String(v || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeQuery(q) {
  return {
    keywords: splitList(q.keywords).map((s) => s.toLowerCase()),
    locations: splitList(q.locations).map((s) => s.toLowerCase()),
    limit: Number.isFinite(q.limit) && q.limit > 0 ? Math.min(q.limit, 200) : DEFAULT_LIMIT,
    boardsFile: q.boardsFile || null,
    // Optional per-search company subset (from the Jobs quick-pick). When set, it
    // overrides the saved board file for THIS search only.
    boards: Array.isArray(q.boards) ? q.boards : null,
    // When true, each returned job carries a `description` (the JD body). Off by
    // default so ordinary discovery stays lean; the JD-mining path turns it on.
    withContent: q.withContent === true || q.withContent === 'true',
  };
}

function loadBoards(boardsFile, inlineBoards) {
  // An explicit inline board list (a per-search subset from the UI quick-pick)
  // takes precedence over the saved file — lets the user narrow ONE search
  // without changing their durable set.
  if (Array.isArray(inlineBoards) && inlineBoards.length) {
    return inlineBoards
      .filter((b) => b && PROVIDERS[b.provider] && b.token)
      .map((b) => ({ provider: b.provider, token: String(b.token), company: b.company || b.token }));
  }
  const path = boardsFile
    ? resolve(process.cwd(), boardsFile)
    : resolve(REPO_ROOT, 'data', 'job-boards.yaml');
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (e) {
    throw new Error(`could not read board list at ${path}: ${e.message}`);
  }
  const doc = yaml.load(raw);
  const boards = Array.isArray(doc?.boards) ? doc.boards : [];
  if (!boards.length) throw new Error(`no boards in ${path}`);
  // Validate + keep only supported providers.
  return boards
    .filter((b) => b && PROVIDERS[b.provider] && b.token)
    .map((b) => ({ provider: b.provider, token: String(b.token), company: b.company || b.token }));
}

// --- main --------------------------------------------------------------------

export async function searchJobs(query) {
  const boards = loadBoards(query.boardsFile, query.boards);
  const errors = [];
  const collected = [];

  // Fetch boards concurrently but politely (small pool). Each board failure is
  // isolated — one dead token never sinks the whole search.
  const results = await Promise.allSettled(
    boards.map(async (board) => {
      const prov = PROVIDERS[board.provider];
      const json = await fetchJson(prov.url(board.token, query.withContent, query));
      const jobs = prov.normalize(json, board, query.withContent);
      // Server-filtered sources (e.g. Amazon) already matched the keywords, so
      // tag them to skip the local title-keyword gate (which would over-filter,
      // since the match may be in the JD body, not the title).
      return { board, jobs, serverFiltered: !!prov.serverFiltered };
    }),
  );

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const board = boards[i];
    if (r.status === 'fulfilled') {
      // Carry serverFiltered onto each job so the filter step can honor it.
      for (const job of r.value.jobs) collected.push({ ...job, _serverFiltered: r.value.serverFiltered });
    } else {
      errors.push({ board: `${board.provider}/${board.token}`, error: r.reason?.message || 'failed' });
    }
  }

  // Filter → dedupe by id → cap.
  const seen = new Set();
  const filtered = [];
  for (const job of collected) {
    if (!job.title || !job.url) continue;
    // ATS sources return everything → filter by title keyword. Server-filtered
    // sources already matched → don't re-gate on title.
    if (!job._serverFiltered && !matchesKeywords(job.title, query.keywords)) continue;
    if (!matchesLocation(job.location, query.locations)) continue;
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    const { _serverFiltered, ...clean } = job; // strip the internal flag
    filtered.push(clean);
  }

  filtered.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const jobs = filtered.slice(0, query.limit);

  return {
    jobs,
    meta: {
      boardsSearched: boards.length,
      boardsFailed: errors.length,
      totalBeforeFilter: collected.length,
      matched: filtered.length,
      returned: jobs.length,
      query: { keywords: query.keywords, locations: query.locations, limit: query.limit },
      errors,
    },
  };
}

async function main() {
  const query = parseArgs(process.argv.slice(2));
  const out = await searchJobs(query);
  if (out.jobs.length === 0 && out.meta.boardsFailed === out.meta.boardsSearched) {
    throw new Error('every board failed — check your network or the seed list');
  }
  process.stdout.write(JSON.stringify(out) + '\n');
}

// CLI only; importing (tests / server reuse) is side-effect free.
const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  main().catch((err) => {
    process.stderr.write(`search-jobs failed: ${err.message}\n`);
    process.exit(1);
  });
}
