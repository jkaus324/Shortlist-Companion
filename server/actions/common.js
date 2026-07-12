// common.js — shared helpers for action handlers.
//
// Every action follows the same skeleton: run inside a try/catch, drive an SSE
// run (progress → token → done), and on ANY failure emit an `error` event whose
// `fallback` is the exact terminal command that does the same thing (API.md's
// error/fallback philosophy). These helpers keep each action file tiny.

import * as yamlNs from 'js-yaml';

// The bundled js-yaml fork exposes load/dump as named exports (no default).
// Feature-detect so we work whether it's the classic default-export build or
// the named-export fork. // INTEGRATION: sibling libs import the default; this
// shim just makes the server robust to whichever shape is installed.
const yaml = {
  load: yamlNs.load || (yamlNs.default && yamlNs.default.load),
  dump: yamlNs.dump || (yamlNs.default && yamlNs.default.dump),
};

export function yamlLoad(str) {
  try {
    return yaml.load(str);
  } catch {
    return null;
  }
}

export function yamlDump(obj) {
  if (yaml.dump) return yaml.dump(obj);
  // Extremely defensive fallback — should never hit with js-yaml present.
  return JSON.stringify(obj, null, 2);
}

/**
 * The canonical terminal-fallback command for each action, surfaced verbatim
 * in the SSE `error` event so the product degrades to "run this" — never
 * "broken". These mirror the npm scripts / node invocations in AGENTS.md.
 */
// These mirror AGENTS.md verbatim — the bare-CLI way to run each action with no
// dashboard. The pattern is: from the repo root, hand the prompt to your local
// `claude` with CLAUDE.md as the system prompt. (There is intentionally no
// `npm run action` wrapper — the terminal flow IS the `claude -p` invocation.)
const CLI = (prompt) =>
  `In the repo root, run: claude -p "$(cat ${prompt})" --append-system-prompt "$(cat CLAUDE.md)" --add-dir . — see AGENTS.md.`;

export const FALLBACK = {
  upload:
    'Paste your resume as Markdown into workspace/resumes/v0/resume.md, then click Score. ' +
    'Or parse it in your terminal — ' + CLI('prompts/score.md'),
  score: CLI('prompts/score.md'),
  'deep-dive':
    'Run the deep-dive interactively: claude "$(cat prompts/deep-dive.md)" --append-system-prompt "$(cat CLAUDE.md)" --add-dir . — see AGENTS.md.',
  rewrite: CLI('prompts/rewrite.md'),
  'compile-jd': 'Paste the JD text into the box instead, or ' + CLI('prompts/compile-jd.md'),
  tailor: CLI('prompts/tailor.md'),
  'cover-note': CLI('prompts/cover-note.md'),
  screening: CLI('prompts/screening.md'),
  export:
    'Render it directly in your terminal: node scripts/export-pdf.mjs <version> [slug] [template] ' +
    '(needs Typst — install with `brew install typst`).',
  'fetch-jd': 'Fetch failed — paste the JD text into the box instead, or run: node scripts/fetch-jd.mjs <url>',
  'search-jobs':
    'Search job boards in your terminal: node scripts/search-jobs.mjs --keywords "backend,java" ' +
    '--locations "remote,bangalore" — edit the board list at data/job-boards.yaml.',
  fit:
    'Assess fit in your terminal: fetch the posting with node scripts/fetch-jd.mjs <job-url> into ' +
    'workspace/jobs/<id>/jd.md, then ' + CLI('prompts/fit.md'),
  pursue:
    'Pursue a job manually: copy its posting into workspace/jds/<slug>/jd.md and create a status.yaml — see AGENTS.md.',
  'apply-prep': CLI('prompts/apply-prep.md'),
  'mine-jds':
    'Mine real JDs in your terminal: node scripts/search-jobs.mjs --keywords "<role>" --withContent > /tmp/jds.json, ' +
    'then hand them to ' + CLI('prompts/mine-jds.md'),
};

/** Build the extra-context string handed to claude describing exact paths. */
export function contextBlock(lines) {
  return ['## Invocation context (from the server)', ...lines].join('\n');
}

/**
 * Replace the single fenced ```yaml machine block in `markdown` with a freshly
 * dumped, clamped object. If the block can't be located safely, returns the
 * input unchanged (never corrupt the human-readable report).
 */
export function replaceMachineBlock(markdown, obj) {
  const re = /([`~]{3,})[ \t]*yaml[ \t]+machine[ \t]*\r?\n[\s\S]*?\r?\n\1[ \t]*(?=\n|$)/i;
  const m = re.exec(markdown);
  if (!m) return markdown;
  let body;
  try {
    body = yamlDump(obj);
  } catch {
    return markdown;
  }
  const fence = m[1];
  const block = `${fence}yaml machine\n${body.trimEnd()}\n${fence}`;
  return markdown.slice(0, m.index) + block + markdown.slice(m.index + m[0].length);
}
