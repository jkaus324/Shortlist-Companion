#!/usr/bin/env node
// export-pdf.mjs — render a resume version to an ATS-safe PDF via Typst.
//
// Backs POST /api/actions/export and runs standalone:
//     node scripts/export-pdf.mjs <version> [slug] [template]
//   e.g.
//     node scripts/export-pdf.mjs 0
//     node scripts/export-pdf.mjs 1 uber-sde2 ats-compact
//
// Pipeline (content-feeding approach (a) — the template reads JSON):
//   1. Read workspace/resumes/v{N}/resume.md (the canonical, template-agnostic
//      markdown; see workspace/README.md).
//   2. Parse it into a structured "resume model" (headings → sections, ### →
//      entries, - → bullets, **bold**, [text](url) links, [[ASK: …]]).
//      The template never parses markdown; it renders this structured model as
//      plain data (json() values are literal strings, not Typst markup), so no
//      markdown/Typst special characters can leak into the layout.
//   3. Write that model to a temp JSON file.
//   4. Invoke `typst compile --input data-file=<json> --input paper=<paper>
//      templates/<template>.typ <out.pdf>`.
//   5. Return { pdfPath, warnings } and print warnings (e.g. [[ASK: …]] gaps).
//
// [[ASK: …]] handling: rendered VISIBLY as "[ASK: …]" (bracketed, bold) so the
// user cannot silently ship a resume with a hidden gap, AND every occurrence is
// collected into `warnings` and printed to stderr.
//
// Missing typst: clear error + install hint, exit 1.
//
// Zero runtime dependencies beyond Node's stdlib (the markdown parse is
// hand-rolled and resume-scoped — no marked/markdown-it needed).

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Honor WORKSPACE_DIR (relative to ROOT or absolute) to match server/lib/workspace.js,
// so the exporter can run against the example workspace or a custom location.
const WORKSPACE = process.env.WORKSPACE_DIR
  ? path.resolve(ROOT, process.env.WORKSPACE_DIR)
  : path.join(ROOT, 'workspace');
const TEMPLATES_DIR = path.join(ROOT, 'templates');
const EXPORTS_DIR = path.join(WORKSPACE, 'exports');

const TYPST_HINT =
  'Typst not found. Install it: `brew install typst` (macOS) or ' +
  '`cargo install --locked typst-cli`. See https://github.com/typst/typst';

// Templates the exporter is allowed to invoke (guards against path traversal
// via the `template` argument, e.g. "../../etc/whatever").
const ALLOWED_TEMPLATES = new Set(['ats-clean', 'ats-compact']);
const DEFAULT_TEMPLATE = 'ats-clean';
const DEFAULT_PAPER = 'us-letter';

// --- markdown → resume model -------------------------------------------------

/**
 * Normalize a raw markdown text fragment for the JSON model.
 *
 * IMPORTANT: we do NOT escape Typst markup here. The template reads the model
 * with `json()`, whose values are literal Typst *strings*, not markup — they
 * are never re-parsed as Typst syntax, so backslash-escaping would only inject
 * visible backslashes into the PDF (e.g. "p99 \< 120ms"). The ATS-safe path
 * relies on this: content stays plain text, formatting comes only from the
 * structured run flags (bold/url), never from characters in the text.
 *
 * We just collapse internal whitespace runs and trim — the source markdown is
 * trusted local content, not attacker input.
 */
function cleanText(s) {
  if (s == null) return '';
  return String(s).replace(/\s+/g, ' ');
}

/**
 * Parse inline markdown (bold, links, [[ASK: …]]) into an array of runs:
 *   { text, bold?, url? }
 * `text` is plain (unescaped) — see cleanText.  Collects any [[ASK: …]] into `asks`.
 */
function parseInline(raw, asks) {
  const runs = [];
  let i = 0;
  const n = raw.length;
  // buffer of plain text accumulating with a given bold state
  let buf = '';
  let bold = false;
  const flush = () => {
    if (buf.length > 0) {
      runs.push({ text: cleanText(buf), bold });
      buf = '';
    }
  };

  while (i < n) {
    // [[ASK: …]] — visible, bracketed, bold; also recorded as a warning.
    if (raw.startsWith('[[ASK:', i)) {
      const end = raw.indexOf(']]', i);
      if (end !== -1) {
        const inner = raw.slice(i + 2, end).trim(); // "ASK: …"
        asks.push(inner);
        flush();
        runs.push({ text: cleanText('[' + inner + ']'), bold: true });
        i = end + 2;
        continue;
      }
    }

    // **bold** toggle
    if (raw.startsWith('**', i)) {
      flush();
      bold = !bold;
      i += 2;
      continue;
    }

    // [text](url) link
    if (raw[i] === '[') {
      const close = raw.indexOf(']', i);
      if (close !== -1 && raw[close + 1] === '(') {
        const paren = raw.indexOf(')', close + 2);
        if (paren !== -1) {
          const label = raw.slice(i + 1, close);
          const url = raw.slice(close + 2, paren).trim();
          flush();
          // A link keeps the current bold state.
          runs.push({ text: cleanText(label), url: normalizeUrl(url), bold });
          i = paren + 1;
          continue;
        }
      }
    }

    buf += raw[i];
    i += 1;
  }
  flush();
  // Never emit an empty run array (Typst renders fine, but keep it tidy).
  return runs;
}

/** Give bare domains an https:// scheme so Typst links resolve; leave mailto:
 *  / tel: / existing schemes alone. */
function normalizeUrl(url) {
  if (!url) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url; // has a scheme
  if (/^[\w.-]+@[\w.-]+\.\w+$/.test(url)) return 'mailto:' + url;
  return 'https://' + url;
}

/** Split contact-header lines like "a@b.com | (415) … | [x](y)" into runs of
 *  contact chips. We keep it simple: split on " | " and parse each as inline,
 *  collapsing to a single {text,url} chip when possible. */
function parseContacts(lines, asks) {
  const chips = [];
  for (const line of lines) {
    for (const part of line.split('|')) {
      const t = part.trim();
      if (!t) continue;
      const runs = parseInline(t, asks);
      // If the whole part is a single link, keep its url; else flatten text.
      if (runs.length === 1 && runs[0].url) {
        chips.push({ text: runs[0].text, url: runs[0].url });
      } else {
        // flatten runs to text (contacts are short; bold is irrelevant here)
        const text = runs.map((r) => r.text).join('');
        const url = runs.find((r) => r.url)?.url;
        chips.push(url ? { text, url } : { text });
      }
    }
  }
  return chips;
}

/**
 * Parse a whole resume.md into the model consumed by the Typst templates.
 * Returns { model, asks:[…] }.
 */
export function parseResume(md) {
  const asks = [];
  // Normalize line endings; keep blank lines (they delimit paragraphs).
  const lines = md.replace(/\r\n?/g, '\n').split('\n');

  let name = '';
  const contactLines = [];
  const sections = [];
  let current = null; // current section {heading, blocks}
  let pendingEntry = null; // current entry block awaiting bullets

  // paragraph accumulator (for prose between headings)
  let paraLines = [];

  const closeEntry = () => {
    pendingEntry = null;
  };
  const flushPara = () => {
    if (paraLines.length === 0) return;
    const text = paraLines.join(' ').trim();
    paraLines = [];
    if (!text || !current) return;
    current.blocks.push({ type: 'paragraph', content: parseInline(text, asks) });
  };
  const ensureSection = () => {
    // Content before the first ## goes into an untitled leading section only
    // if it's not the name/contacts. In practice everything real lives under
    // ##, so we lazily create a section if prose appears early.
    if (!current) {
      current = { heading: '', blocks: [] };
      sections.push(current);
    }
    return current;
  };

  let seenName = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trim();

    // H1 — the candidate's name (first one wins).
    const h1 = /^#\s+(.*)$/.exec(trimmed);
    if (h1) {
      flushPara();
      closeEntry();
      if (!seenName) {
        name = cleanText(h1[1].trim());
        seenName = true;
      }
      continue;
    }

    // H2 — a section (SUMMARY, EXPERIENCE, …).
    const h2 = /^##\s+(.*)$/.exec(trimmed);
    if (h2) {
      flushPara();
      closeEntry();
      current = { heading: h2[1].trim(), blocks: [] };
      sections.push(current);
      continue;
    }

    // H3 — an entry (job / degree / named project) inside a section.
    const h3 = /^###\s+(.*)$/.exec(trimmed);
    if (h3) {
      flushPara();
      ensureSection();
      pendingEntry = {
        type: 'entry',
        title: parseInline(h3[1].trim(), asks),
        meta: [],
        items: [],
      };
      current.blocks.push(pendingEntry);
      continue;
    }

    // Blank line — paragraph break; does NOT close an entry (bullets may
    // follow after a blank line in some resumes) unless prose has accumulated.
    if (trimmed === '') {
      flushPara();
      continue;
    }

    // Bullet: "- " or "* " (but not "**" bold-only start of a paragraph).
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    if (bullet && !/^\*\*/.test(trimmed)) {
      flushPara();
      const runs = parseInline(bullet[1].trim(), asks);
      if (pendingEntry) {
        pendingEntry.items.push(runs);
      } else {
        // free-standing bullet list in a section (e.g. Skills)
        ensureSection();
        const last = current.blocks[current.blocks.length - 1];
        if (last && last.type === 'bullets') {
          last.items.push(runs);
        } else {
          current.blocks.push({ type: 'bullets', items: [runs] });
        }
      }
      continue;
    }

    // Emphasis-only line directly under an entry → its meta line
    // (e.g. "*Mar 2022 – Present · San Francisco*").
    const emphOnly = /^\*(.+)\*$/.exec(trimmed);
    if (emphOnly && pendingEntry && pendingEntry.meta.length === 0 &&
        pendingEntry.items.length === 0) {
      pendingEntry.meta = parseInline(emphOnly[1].trim(), asks);
      continue;
    }

    // Otherwise it's prose. Before the first section, treat the first
    // non-name prose lines as contact lines.
    if (!current && seenName) {
      contactLines.push(trimmed);
      continue;
    }
    if (!seenName) {
      // Content before any name/heading — rare; treat as prose in a section.
      paraLines.push(trimmed);
      continue;
    }
    // Prose inside a section closes any open entry's bullet context.
    closeEntry();
    paraLines.push(trimmed);
  }
  flushPara();

  const contacts = parseContacts(contactLines, asks);

  return {
    model: { name, contacts, sections },
    asks,
  };
}

// --- typst invocation --------------------------------------------------------

function runTypst(args, cwd) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('typst', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: 127, stdout: '', stderr: String(e?.message || e) });
      return;
    }
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += d.toString(); });
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => {
      resolve({ code: 127, stdout: out, stderr: err || String(e?.message || e) });
    });
    child.on('close', (code) => resolve({ code, stdout: out, stderr: err }));
  });
}

// --- main export -------------------------------------------------------------

/**
 * Render resumes/v{N}/resume.md to exports/v{N}[-slug].pdf using a Typst
 * template. Approach (a): parse markdown → JSON model → template reads JSON.
 *
 * @param {object} args
 * @param {number|string} args.resumeVersion  version N (required)
 * @param {string} [args.slug]                optional JD slug for the filename
 * @param {string} [args.template]            "ats-clean" (default) | "ats-compact"
 * @param {string} [args.paper]               "us-letter" (default) | "a4"
 * @returns {Promise<{pdfPath:string, warnings:string[]}>}
 */
export async function exportPdf({ resumeVersion, slug, template, paper } = {}) {
  const warnings = [];

  if (resumeVersion === undefined || resumeVersion === null || `${resumeVersion}` === '') {
    throw new Error('exportPdf: resumeVersion is required.');
  }
  const version = String(resumeVersion).replace(/^v/i, '');
  if (!/^\d+$/.test(version)) {
    throw new Error(`exportPdf: invalid resumeVersion "${resumeVersion}" (expected a number like 0, 1, 2).`);
  }

  const tmpl = template || DEFAULT_TEMPLATE;
  if (!ALLOWED_TEMPLATES.has(tmpl)) {
    throw new Error(
      `exportPdf: unknown template "${tmpl}". Available: ${[...ALLOWED_TEMPLATES].join(', ')}.`
    );
  }
  const paperSize = (paper || DEFAULT_PAPER).toLowerCase();
  if (!['us-letter', 'a4'].includes(paperSize)) {
    throw new Error(`exportPdf: invalid paper "${paper}" (expected "us-letter" or "a4").`);
  }

  const resumePath = path.join(WORKSPACE, 'resumes', `v${version}`, 'resume.md');
  if (!fs.existsSync(resumePath)) {
    throw new Error(`exportPdf: resume not found at ${resumePath}`);
  }

  const md = await fsp.readFile(resumePath, 'utf8');
  const { model, asks } = parseResume(md);
  for (const a of asks) {
    warnings.push(`Unresolved placeholder rendered in PDF: [[${a}]]`);
  }

  // Write the model to a temp JSON file the template reads via --input.
  // It MUST live inside --root: Typst's json() resolves paths against --root
  // and refuses to read files outside it, so we keep the temp dir in-tree.
  const tmpDir = await fsp.mkdtemp(path.join(WORKSPACE, '.export-tmp-'));
  const dataFile = path.join(tmpDir, 'resume.json');
  await fsp.writeFile(dataFile, JSON.stringify(model), 'utf8');
  // Path passed to Typst must be relative to --root (project root).
  const dataFileRel = path.relative(ROOT, dataFile);

  await fsp.mkdir(EXPORTS_DIR, { recursive: true });
  const fileName = slug ? `v${version}-${slugify(slug)}.pdf` : `v${version}.pdf`;
  const pdfPath = path.join(EXPORTS_DIR, fileName);

  const templatePath = path.join(TEMPLATES_DIR, `${tmpl}.typ`);
  const args = [
    'compile',
    '--input', `data-file=/${dataFileRel.split(path.sep).join('/')}`,
    '--input', `paper=${paperSize}`,
    // Let Typst read the JSON and the shared lib next to the template.
    '--root', ROOT,
    templatePath,
    pdfPath,
  ];

  const { code, stderr } = await runTypst(args, ROOT);

  // Clean up temp regardless of outcome.
  await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});

  if (code === 127) {
    const err = new Error(TYPST_HINT);
    err.code = 'TYPST_NOT_FOUND';
    throw err;
  }
  if (code !== 0) {
    throw new Error(
      `typst compile failed (exit ${code}) for template "${tmpl}".\n${stderr.trim()}`
    );
  }

  return { pdfPath, warnings };
}

/** Filesystem-safe slug for the output filename. */
function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'jd';
}

// --- CLI ---------------------------------------------------------------------

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  const [version, slug, template] = process.argv.slice(2);
  if (!version || version === '-h' || version === '--help') {
    process.stderr.write(
      'Usage: node scripts/export-pdf.mjs <version> [slug] [template]\n' +
      '  version   resume version number, e.g. 0, 1, 2 (v-prefix ok)\n' +
      '  slug      optional JD slug for the filename (v{N}-{slug}.pdf)\n' +
      '  template  ats-clean (default) | ats-compact\n' +
      '\nExamples:\n' +
      '  node scripts/export-pdf.mjs 0\n' +
      '  node scripts/export-pdf.mjs 1 uber-sde2 ats-compact\n'
    );
    process.exit(version ? 0 : 1);
  }

  exportPdf({ resumeVersion: version, slug, template })
    .then(({ pdfPath, warnings }) => {
      if (warnings.length) {
        process.stderr.write('\n⚠  Warnings:\n');
        for (const w of warnings) process.stderr.write('   • ' + w + '\n');
        process.stderr.write(
          '\nThese [[ASK: …]] placeholders are visible in the PDF. Resolve them ' +
          'in resume.md before you send this resume.\n'
        );
      }
      process.stdout.write(`\nWrote ${pdfPath}\n`);
      process.exit(0);
    })
    .catch((e) => {
      if (e.code === 'TYPST_NOT_FOUND') {
        process.stderr.write('\nError: ' + e.message + '\n');
      } else {
        process.stderr.write('\nExport failed: ' + (e?.message || e) + '\n');
      }
      process.exit(1);
    });
}
