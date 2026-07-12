#!/usr/bin/env node
// check-egress.mjs — THE PRIVACY GUARD (run in CI).
//
// Statically scans server/ and web/src/ for outbound-network patterns and fails
// the build (exit 1) if any are found. This is the machine-enforced half of the
// product's core promise: "no data leaves the machine except the user's Claude."
//
// Allowed (never flagged):
//   (a) localhost / 127.0.0.1 / [::1] targets
//   (b) spawning the `claude` CLI (that IS the user's AI; it's the whole point)
//   (c) the two allowlisted networked scripts — scripts/fetch-jd.mjs (JD fetch,
//       SSRF-guarded) and scripts/search-jobs.mjs (job discovery, host-locked to
//       the three public ATS APIs). These are the "audited egress" surface: the
//       resume/PII never flow through them — they read public listings only.
//   (d) any line carrying an inline `// egress-ok: <reason>` escape hatch
//
// Zero dependencies. Pure line-based static scan (no AST) — intentionally
// conservative: it errs toward flagging so a reviewer must consciously allow.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Directories to scan (relative to repo root). Missing dirs are skipped quietly.
const SCAN_DIRS = ['server', join('web', 'src')];

// Files (repo-relative, posix-style) that are allowed to make network calls.
const ALLOWLISTED_FILES = new Set(['scripts/fetch-jd.mjs', 'scripts/search-jobs.mjs']);

// Extensions we treat as source.
const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']);

// Directories never worth scanning.
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next']);

// Inline escape hatch: `// egress-ok: reason` or `/* egress-ok: reason */`.
const OK_MARKER = /egress-ok\s*:/i;

// Patterns that indicate an outbound network capability. Each has a matcher and
// a human label. We deliberately keep these broad.
const PATTERNS = [
  { label: 'fetch()', re: /\bfetch\s*\(/ },
  { label: 'axios', re: /\baxios\b/ },
  { label: 'node:http request', re: /\bhttp\.(request|get)\s*\(/ },
  { label: 'node:https request', re: /\bhttps\.(request|get)\s*\(/ },
  { label: 'net.connect / createConnection', re: /\bnet\.(connect|createConnection)\s*\(/ },
  { label: 'tls.connect', re: /\btls\.connect\s*\(/ },
  { label: 'dgram / UDP socket', re: /\bdgram\b/ },
  { label: 'dns lookup', re: /\bdns\b\s*\.\s*\w+|\bdns\/promises\b|['"]node:dns['"]|['"]dns['"]/ },
  { label: 'WebSocket', re: /\bnew\s+WebSocket\s*\(|\bWebSocket\s*\(|['"]ws['"]/ },
  { label: 'undici', re: /\bundici\b/ },
  { label: 'got / node-fetch / superagent / request', re: /['"](got|node-fetch|superagent|request|phin|needle)['"]/ },
  { label: 'XMLHttpRequest', re: /\bXMLHttpRequest\b/ },
  { label: 'navigator.sendBeacon', re: /\bsendBeacon\s*\(/ },
  { label: 'EventSource', re: /\bnew\s+EventSource\s*\(/ },
  { label: "import 'http(s)'", re: /(?:import|require)\b[^;\n]*['"](?:node:)?https?['"]/ },
];

// A line matches "localhost" and can be exempted only when the URL/host in it is
// clearly a loopback target. Broad but effective for source scanning.
const LOCALHOST_RE = /localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0/;

// Lines that reference the claude CLI specifically (spawn/exec of `claude`).
// We only exempt when a network pattern also happens to appear — but in practice
// spawning claude does not hit our PATTERNS, so this is a belt-and-suspenders
// exemption for lines that mention claude alongside e.g. a comment.
const CLAUDE_CLI_RE = /\bclaude\b/;

/** Recursively collect source files under a directory. */
function collect(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // dir doesn't exist yet — fine.
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.') && ent.name !== '.') {
      // allow scanning of dotfiles? skip hidden dirs, keep it simple.
    }
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      collect(full, out);
    } else if (ent.isFile()) {
      const dot = ent.name.lastIndexOf('.');
      const ext = dot >= 0 ? ent.name.slice(dot) : '';
      if (SOURCE_EXT.has(ext)) out.push(full);
    }
  }
}

function toPosixRel(absPath) {
  return relative(ROOT, absPath).split(sep).join('/');
}

function main() {
  const files = [];
  for (const d of SCAN_DIRS) collect(join(ROOT, d), files);

  const violations = [];
  let allowlistedHits = 0;
  let markerExempted = 0;
  let localhostExempted = 0;
  let scannedFiles = 0;

  for (const file of files.sort()) {
    const rel = toPosixRel(file);
    let content;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    scannedFiles++;

    const isAllowlisted = ALLOWLISTED_FILES.has(rel);
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let matchedLabel = null;
      for (const p of PATTERNS) {
        if (p.re.test(line)) { matchedLabel = p.label; break; }
      }
      if (!matchedLabel) continue;

      // Exemption ladder ------------------------------------------------------
      if (isAllowlisted) { allowlistedHits++; continue; }              // (c)
      if (OK_MARKER.test(line)) { markerExempted++; continue; }        // (d)
      if (LOCALHOST_RE.test(line)) { localhostExempted++; continue; }  // (a)
      // (b): a line that is spawning the claude CLI without any real net API.
      // Our PATTERNS shouldn't match a plain spawn('claude'), but if a line
      // mentions claude AND doesn't reference an http/socket host, don't flag.
      if (CLAUDE_CLI_RE.test(line) && !/https?:\/\/|\.request\(|\.connect\(/.test(line)) {
        continue;
      }

      violations.push({ rel, line: i + 1, label: matchedLabel, text: line.trim() });
    }
  }

  // Report ------------------------------------------------------------------
  const RED = process.stdout.isTTY ? '\x1b[31m' : '';
  const GRN = process.stdout.isTTY ? '\x1b[32m' : '';
  const DIM = process.stdout.isTTY ? '\x1b[2m' : '';
  const RST = process.stdout.isTTY ? '\x1b[0m' : '';

  console.log(`egress-guard: scanned ${scannedFiles} source file(s) under ${SCAN_DIRS.join(', ')}`);
  console.log(
    `${DIM}exempted: ${allowlistedHits} allowlisted, ${localhostExempted} localhost, ` +
      `${markerExempted} egress-ok marker${RST}`,
  );

  if (violations.length === 0) {
    console.log(`${GRN}✓ no outbound-network patterns found — privacy guarantee intact.${RST}`);
    process.exit(0);
  }

  console.error(`\n${RED}✗ ${violations.length} egress violation(s) — data may leave the machine:${RST}\n`);
  for (const v of violations) {
    console.error(`  ${RED}${v.rel}:${v.line}${RST}  [${v.label}]`);
    console.error(`    ${DIM}${v.text}${RST}`);
  }
  console.error(
    `\nFix: route through the user's local claude / localhost, move the call into ` +
      `scripts/fetch-jd.mjs (the sole allowlisted networked script), or — if it is ` +
      `genuinely safe — annotate the line with \`// egress-ok: <reason>\`.`,
  );
  process.exit(1);
}

main();
