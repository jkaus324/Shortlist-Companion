// run-evals.mjs — the rubric regression net.
//
// For each fixture under eval/fixtures/<name>/resume.md, this harness:
//   1. stages the fixture into an ISOLATED temp workspace as resumes/v0/resume.md
//      (the user's real workspace/ is never touched),
//   2. invokes the REAL score action via the local `claude` CLI — the exact
//      flag string server/lib/claude.js uses,
//   3. reads the scores/v0.md the model wrote, parses the machine block with the
//      server's parseMachineBlock, re-validates with validateScore,
//   4. ASSERTS the overall lands in the expected range, the flagged dimensions
//      are low/high as expected, and the expected red flags fired.
//
// It prints a per-fixture PASS/FAIL table and a summary.
//
// The `claude` call is slow (~1-3 min each) and needs the CLI present, so the
// harness:
//   (a) checks `claude --version` first and SKIPS GRACEFULLY (exit 0) if absent,
//   (b) runs fixtures sequentially with a clear progress line,
//   (c) exits 1 ONLY if claude IS present and a fixture lands out of range.
//
// Flags:
//   --fixture <name>   run a single fixture
//   --self-test        no claude: score fixtures from a pre-supplied score file
//                      (used to prove the parse/validate/assert wiring; see below)
//   --keep-temp        don't delete the temp workspaces (for debugging)
//
// Env:
//   CLAUDE_BIN         override the claude binary (matches server/lib/claude.js)
//   CLAUDE_TIMEOUT_MS  per-fixture timeout (default 6 min)
//
// Run: node eval/run-evals.mjs

import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const FIXTURES_DIR = join(__dirname, 'fixtures');
const EXPECTATIONS_PATH = join(__dirname, 'expectations.yaml');

const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const TIMEOUT_MS = Number(process.env.CLAUDE_TIMEOUT_MS || 6 * 60_000);

// Reuse the SAME libraries the server trusts — no reimplementation.
const { parseMachineBlock } = await import('../server/lib/workspace.js');
const { validateScore, loadRubric } = await import('../server/lib/validate.js');

// --- CLI args ----------------------------------------------------------------

const args = process.argv.slice(2);
const only = argVal('--fixture');
const selfTest = args.includes('--self-test');
const keepTemp = args.includes('--keep-temp');

function argVal(name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

// --- load expectations + fixtures --------------------------------------------

// Synonym sets so an expected red-flag id matches the PROSE the model emits.
// Keyed to rubrics/sde-switcher.yaml red_flags[].id. If the rubric grows a new
// red flag, add its wording synonyms here (or the harness falls back to the
// id/underscore-split, which still works for a literal id emission).
const RED_FLAG_SYNONYMS = {
  no_metrics: ['no metric', 'no metrics', 'no quantified', 'no number', 'zero number', 'zero quantified', 'unquantified', 'without metrics', 'no measurable'],
  team_only_language: ['team language', 'team only', "'we'", '"we"', 'team-only', 'part of the team', 'no individual ownership', "no 'i owned'", 'no ownership'],
  two_column_layout: ['two-column', 'two column', 'multi-column', 'multi column', 'columns', 'ats parse', 'ats parser', 'parse hazard', 'right column', 'table-based layout'],
  skills_soup: ['skills soup', 'skills-soup', 'skills list', 'skill list', 'skills section', 'laundry list', 'keyword', 'no evidence any', 'unused skills', 'padded skills'],
};

const expectations = yaml.load(readFileSync(EXPECTATIONS_PATH, 'utf8')) || {};
const defaults = expectations.defaults || { low_max: 4, high_min: 7 };
const fixtureExpectations = expectations.fixtures || {};
const ordering = expectations.ordering || [];

function listFixtures() {
  if (!existsSync(FIXTURES_DIR)) return [];
  return readdirSync(FIXTURES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(FIXTURES_DIR, d.name, 'resume.md')))
    .map((d) => d.name)
    .sort();
}

let fixtures = listFixtures();
if (only) {
  if (!fixtures.includes(only)) {
    console.error(`No such fixture: ${only}. Available: ${fixtures.join(', ')}`);
    process.exit(2);
  }
  fixtures = [only];
}

// --- claude presence check ---------------------------------------------------

function claudePresent() {
  try {
    const r = spawnSync(CLAUDE_BIN, ['--version'], { stdio: 'ignore', timeout: 15_000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

// --- staging: an isolated repo-like root with a real workspace/ --------------
//
// The score prompt writes to the literal path `workspace/scores/v{N}.md` under
// the CLI's cwd / --add-dir. To keep the user's real workspace/ untouched we
// build a temp root that LOOKS like the repo (symlinks to prompts/, rubrics/,
// CLAUDE.md, prompts is what score.md reads) but owns a fresh workspace/ dir.

function stageWorkspace(fixtureName) {
  const root = mkdtempSync(join(tmpdir(), `eval-${fixtureName}-`));
  // Symlink the read-only inputs the score action needs from the real repo.
  for (const entry of ['prompts', 'rubrics', 'CLAUDE.md']) {
    const src = join(REPO_ROOT, entry);
    if (existsSync(src)) symlinkSync(src, join(root, entry));
  }
  // Fresh workspace with the fixture staged as v0.
  const resumeDir = join(root, 'workspace', 'resumes', 'v0');
  mkdirSync(resumeDir, { recursive: true });
  cpSync(join(FIXTURES_DIR, fixtureName, 'resume.md'), join(resumeDir, 'resume.md'));
  mkdirSync(join(root, 'workspace', 'scores'), { recursive: true });
  return root;
}

// --- claude invocation (mirrors server/lib/claude.js CLAUDE_ARGS) ------------

function readRepoFile(rel) {
  const p = join(REPO_ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

const CONTEXT = [
  'Context for this run:',
  '- Score resume VERSION: 0.',
  '- Read the resume from `workspace/resumes/v0/resume.md`.',
  '- Apply `rubrics/sde-switcher.yaml` exactly.',
  '- Write the report to `workspace/scores/v0.md` (Markdown body + one ```yaml machine block).',
].join('\n');

function runClaudeForFixture(root) {
  return new Promise((resolvePromise, reject) => {
    const promptBody = readRepoFile('prompts/score.md');
    const systemPrompt = readRepoFile('CLAUDE.md');
    const fullPrompt = [promptBody, CONTEXT].filter((s) => s && s.trim()).join('\n\n---\n\n');

    // Same flag string as server/lib/claude.js, but --add-dir + cwd point at the
    // isolated temp root so `workspace/` resolves to our staged copy.
    const cliArgs = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--dangerously-skip-permissions',
      '--add-dir', root,
    ];
    if (systemPrompt.trim()) cliArgs.push('--append-system-prompt', systemPrompt);
    cliArgs.push(fullPrompt);

    let child;
    try {
      child = spawn(CLAUDE_BIN, cliArgs, {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch (err) {
      reject(new Error(`could not spawn "${CLAUDE_BIN}": ${err.message}`));
      return;
    }

    let stderr = '';
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(arg);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish(reject, new Error(`claude timed out after ${TIMEOUT_MS}ms`));
    }, TIMEOUT_MS);

    // We don't need to parse the stream — the model writes the file itself.
    // Just drain stdout so the pipe doesn't fill, and capture stderr.
    child.stdout.on('data', () => {});
    child.stderr.on('data', (c) => { stderr += c.toString(); });
    child.on('error', (err) => finish(reject, new Error(`claude process error: ${err.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        finish(reject, new Error(`claude exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 400)}` : ''}`));
        return;
      }
      finish(resolvePromise, null);
    });
  });
}

// --- assertion logic ---------------------------------------------------------
//
// Given a validated score object + a fixture's expectations, return a list of
// failure strings (empty = pass). Pure, so it's unit-testable via --self-test.

export function assertScore(name, exp, validated) {
  const failures = [];
  const lowMax = defaults.low_max ?? 4;
  const highMin = defaults.high_min ?? 7;
  const overall = validated.overall;

  // overall range
  if (typeof overall !== 'number') {
    failures.push(`overall is not a number (${overall})`);
  } else {
    if (exp.overall_min != null && overall < exp.overall_min) {
      failures.push(`overall ${overall} < min ${exp.overall_min}`);
    }
    if (exp.overall_max != null && overall > exp.overall_max) {
      failures.push(`overall ${overall} > max ${exp.overall_max}`);
    }
  }

  const byId = {};
  for (const d of validated.dimensions || []) if (d && d.id) byId[d.id] = d;

  for (const id of exp.low_dimensions || []) {
    const d = byId[id];
    if (!d) { failures.push(`expected low dimension "${id}" not present in score`); continue; }
    if (typeof d.score !== 'number' || d.score > lowMax) {
      failures.push(`dimension "${id}" expected low (<=${lowMax}) but scored ${d.score}`);
    }
  }
  for (const id of exp.high_dimensions || []) {
    const d = byId[id];
    if (!d) { failures.push(`expected high dimension "${id}" not present in score`); continue; }
    if (typeof d.score !== 'number' || d.score < highMin) {
      failures.push(`dimension "${id}" expected high (>=${highMin}) but scored ${d.score}`);
    }
  }

  // red flags: the score prompt emits red flags as free-text PROSE, not rubric
  // ids (e.g. "No quantified bullets anywhere in the resume." rather than
  // "no_metrics"). So we match each expected id/phrase against a set of
  // synonyms — case-insensitive substring, any synonym hits. This keeps the
  // eval robust to the exact wording the model chooses.
  const flagsBlob = (validated.red_flags || []).map((f) => String(f).toLowerCase());
  const fired = (needle) => {
    const syns = RED_FLAG_SYNONYMS[needle] || [
      String(needle).toLowerCase(),
      String(needle).toLowerCase().replace(/_/g, ' '),
    ];
    return flagsBlob.some((f) => syns.some((s) => f.includes(s)));
  };
  for (const rf of exp.expect_red_flags || []) {
    if (!fired(rf)) failures.push(`expected red flag "${rf}" did not fire (got: ${flagsBlob.join(' | ') || 'none'})`);
  }
  for (const rf of exp.forbid_red_flags || []) {
    if (fired(rf)) failures.push(`forbidden red flag "${rf}" fired`);
  }

  return failures;
}

// --- score one fixture -> validated object -----------------------------------

function loadAndValidate(scoreMarkdown, rubric) {
  const machine = parseMachineBlock(scoreMarkdown);
  if (!machine) {
    return { error: 'no machine block found in score output (Blocked report?)' };
  }
  const v = validateScore(machine, rubric);
  // Validator returns a defensively-clamped `fixed` copy; we assert against that
  // (same values the dashboard would trust). Structural errors are surfaced too.
  return { machine, validated: v.fixed || machine, validationErrors: v.errors || [], ok: v.ok };
}

// --- self-test: prove the parse/validate/assert wiring without a live claude --
//
// Points the harness at the shipped example score (examples/workspace/scores/
// v0.md, overall 4) as a synthetic "already scored" fixture, and runs the
// assertion path both ways: a PASS expectation and a deliberately-FAIL one.

function runSelfTest() {
  console.log('self-test: proving parse/validate/assert wiring (no live claude)\n');
  const rubric = loadRubric();
  const exampleScore = readFileSync(
    join(REPO_ROOT, 'examples', 'workspace', 'scores', 'v0.md'),
    'utf8',
  );
  const { validated, validationErrors, ok, error } = loadAndValidate(exampleScore, rubric);
  if (error) {
    console.error(`  ✗ could not parse example score: ${error}`);
    process.exit(1);
  }
  let failed = 0;
  const check = (label, cond) => {
    if (cond) { console.log(`  ✓ ${label}`); }
    else { console.log(`  ✗ ${label}`); failed++; }
  };

  check('example score parses + validates cleanly', ok && validationErrors.length === 0);
  check('example overall is 4', validated.overall === 4);
  check('example has 5 dimensions', (validated.dimensions || []).length === 5);

  // PASS case: expectations that MATCH the known example (overall 4, weak resume,
  // low impact/scope, no_metrics red flag present).
  const passExp = {
    overall_min: 2,
    overall_max: 5,
    low_dimensions: ['impact_quantification', 'scope_ownership'],
    expect_red_flags: ['no_metrics'],
  };
  const passFailures = assertScore('example-pass', passExp, validated);
  check(`assertScore returns PASS (0 failures) for matching expectations [got: ${passFailures.length}]`,
    passFailures.length === 0);

  // FAIL case: expectations that CONTRADICT the example (should be strong 8-10,
  // impact should be HIGH, must not have no_metrics). All three should fail.
  const failExp = {
    overall_min: 8,
    overall_max: 10,
    high_dimensions: ['impact_quantification'],
    forbid_red_flags: ['no_metrics'],
  };
  const failFailures = assertScore('example-fail', failExp, validated);
  check(`assertScore catches out-of-range (>=3 failures) for contradicting expectations [got: ${failFailures.length}]`,
    failFailures.length >= 3);
  if (failFailures.length) {
    for (const f of failFailures) console.log(`      · caught: ${f}`);
  }

  console.log(`\nself-test: ${failed === 0 ? 'ALL WIRING CHECKS PASSED ✓' : `${failed} check(s) FAILED ✗`}`);
  process.exit(failed === 0 ? 0 : 1);
}

if (selfTest) runSelfTest();

// --- main live run -----------------------------------------------------------

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

async function main() {
  if (!claudePresent()) {
    console.log(`\n⚠ claude CLI not found (looked for "${CLAUDE_BIN}").`);
    console.log('  Skipping the live eval run — this is not a failure.');
    console.log('  Install the Claude CLI (or set CLAUDE_BIN) to run the regression net,');
    console.log('  or run `node eval/run-evals.mjs --self-test` to verify the harness wiring.\n');
    process.exit(0);
  }

  const rubric = loadRubric();
  console.log(`\nShortlist Companion — rubric regression net`);
  console.log(`Rubric: ${rubric?.meta?.id || 'sde-switcher'} (version ${rubric?.meta?.version ?? '?'})`);
  console.log(`Fixtures: ${fixtures.length}${only ? ` (single: ${only})` : ''}\n`);

  const results = []; // { name, tier, overall, expRange, failures[], staged, errored }

  for (let i = 0; i < fixtures.length; i++) {
    const name = fixtures[i];
    const exp = fixtureExpectations[name] || {};
    process.stdout.write(`[${i + 1}/${fixtures.length}] ${pad(name, 30)} scoring… `);

    const root = stageWorkspace(name);
    let overall = null;
    let failures = [];
    let errored = null;
    try {
      await runClaudeForFixture(root);
      const scorePath = join(root, 'workspace', 'scores', 'v0.md');
      if (!existsSync(scorePath)) throw new Error('score prompt did not produce workspace/scores/v0.md');
      const md = readFileSync(scorePath, 'utf8');
      const { validated, error, validationErrors } = loadAndValidate(md, rubric);
      if (error) throw new Error(error);
      overall = validated.overall;
      failures = assertScore(name, exp, validated);
      if (validationErrors && validationErrors.length) {
        // Validation "errors" are mostly clamping notes; surface but don't fail
        // unless they indicate a structural break (missing evidence / top_fixes).
        const structural = validationErrors.filter((e) =>
          /empty evidence|top_fixes|not an object|dimensions missing/i.test(e));
        for (const s of structural) failures.push(`structural: ${s}`);
      }
    } catch (err) {
      errored = err.message || String(err);
      failures = [`ERROR: ${errored}`];
    } finally {
      if (!keepTemp) { try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ } }
      else console.log(`\n    (kept temp: ${root})`);
    }

    const pass = failures.length === 0;
    console.log(pass ? `PASS (overall ${overall})` : `FAIL (overall ${overall})`);
    for (const f of failures) console.log(`      · ${f}`);
    results.push({ name, tier: exp.tier || '?', overall, exp, failures, errored });
  }

  // ordering checks (only when both fixtures ran & scored) ---------------------
  const orderingFailures = [];
  const overallByName = {};
  for (const r of results) if (typeof r.overall === 'number') overallByName[r.name] = r.overall;
  for (const rule of ordering) {
    const m = /^(\S+)\s*>\s*(\S+)$/.exec(String(rule).trim());
    if (!m) continue;
    const [, a, b] = m;
    if (a in overallByName && b in overallByName) {
      if (!(overallByName[a] > overallByName[b])) {
        orderingFailures.push(`ordering: expected ${a}(${overallByName[a]}) > ${b}(${overallByName[b]})`);
      }
    }
  }

  // summary table --------------------------------------------------------------
  console.log('\n' + '='.repeat(72));
  console.log(`${pad('FIXTURE', 30)} ${pad('TIER', 7)} ${pad('OVERALL', 8)} ${pad('EXPECT', 9)} RESULT`);
  console.log('-'.repeat(72));
  let passCount = 0;
  for (const r of results) {
    const expRange = r.exp.overall_min != null ? `${r.exp.overall_min}-${r.exp.overall_max}` : '—';
    const ok = r.failures.length === 0;
    if (ok) passCount++;
    console.log(`${pad(r.name, 30)} ${pad(r.tier, 7)} ${pad(r.overall ?? '—', 8)} ${pad(expRange, 9)} ${ok ? 'PASS' : 'FAIL'}`);
  }
  console.log('-'.repeat(72));
  for (const of of orderingFailures) console.log(`  · ${of}`);
  const totalFail = (results.length - passCount) + orderingFailures.length;
  console.log(`\n${passCount}/${results.length} fixtures passed` +
    (orderingFailures.length ? `, ${orderingFailures.length} ordering check(s) failed` : '') + '.');

  process.exit(totalFail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\nharness crashed:', err);
  process.exit(1);
});
