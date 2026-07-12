#!/usr/bin/env node
// doctor.mjs — external-tool health check (the Agent-Reach `doctor` pattern).
//
// Backs GET /api/doctor and also runs standalone:  node scripts/doctor.mjs
// Detects the `claude` CLI and `typst` via their `--version` output.
//
// Output shape (matches API.md):
//   { claude: {ok, version},
//     typst:  {ok, version, hint} }
//
// Missing `typst` disables Export only; missing `claude` disables all AI
// actions (the dashboard still renders existing files). Hints tell the user how
// to install each tool.
//
// Zero dependencies (uses node:child_process). No network calls.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const TYPST_HINT = 'Install Typst: `brew install typst` (macOS) or `cargo install --locked typst-cli`. See https://github.com/typst/typst';
const CLAUDE_HINT = 'Install the Claude CLI: see https://docs.anthropic.com/en/docs/claude-code — then run `claude login`.';

/**
 * Run `<cmd> <args...>`, resolve { ok, stdout, stderr } without throwing.
 * Never inherits a shell (args passed as array) and enforces a short timeout so
 * a hung binary can't block the doctor endpoint.
 */
function run(cmd, args, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolve({ ok: false, stdout: '', stderr: 'spawn failed' });
      return;
    }
    let out = '';
    let err = '';
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve({ ok, stdout: out, stderr: err });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      done(false);
    }, timeoutMs);

    child.stdout?.on('data', (d) => { out += d.toString(); });
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', () => { clearTimeout(timer); done(false); });
    child.on('close', (code) => { clearTimeout(timer); done(code === 0); });
  });
}

/** Pull the first version-like token (e.g. "1.2.3", "0.11.0") from a string. */
function parseVersion(s) {
  if (!s) return null;
  const m = /(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/.exec(s);
  return m ? m[1] : (s.trim().split(/\r?\n/)[0].trim() || null);
}

async function detect(cmd, args = ['--version']) {
  const { ok, stdout, stderr } = await run(cmd, args);
  if (!ok) return { ok: false, version: null };
  const version = parseVersion(stdout || stderr);
  return { ok: true, version };
}

/**
 * Run all tool checks. Returns the doctor payload consumed by the server.
 * Exported so the server can `import { runDoctor }`.
 */
export async function runDoctor() {
  const [claude, typst] = await Promise.all([
    detect('claude', ['--version']),
    detect('typst', ['--version']),
  ]);

  return {
    claude: {
      ok: claude.ok,
      version: claude.version,
      ...(claude.ok ? {} : { hint: CLAUDE_HINT }),
    },
    typst: {
      ok: typst.ok,
      version: typst.version,
      hint: typst.ok ? null : TYPST_HINT,
    },
  };
}

// --- CLI ---------------------------------------------------------------------

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  runDoctor().then((report) => {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    // Non-zero exit only when the essential tool (claude) is missing, so the
    // command is usable in scripts while still surfacing a warning for typst.
    if (!report.claude.ok) {
      process.stderr.write('\nclaude CLI not found — AI actions are disabled.\n');
      process.exit(1);
    }
    process.exit(0);
  });
}
