// Smoke test — verifies the deterministic layer (no live `claude` needed).
// Runs the workspace lib, validator, and changes.md parser against the shipped
// example workspace and asserts the invariants the dashboard depends on.
// Run: npm test   (also runs the egress guard first)

import assert from 'node:assert/strict';

process.env.WORKSPACE_DIR = 'examples/workspace';

const ws = await import('../server/lib/workspace.js');
const { validateScore, validateAnalysis } = await import('../server/lib/validate.js');

let pass = 0;
const ok = (label, fn) => { fn(); console.log(`  ✓ ${label}`); pass++; };

console.log('smoke-test: deterministic layer against examples/workspace\n');

ok('buildTree parses the version DAG (v0→v1)', () => {
  const t = ws.buildTree();
  assert.equal(t.resumes.length, 2);
  assert.equal(t.resumes[1].parent, 0);
  assert.equal(t.resumes[1].hasChanges, true);
});

ok('buildTree surfaces the JD with fit from the analysis machine block', () => {
  const t = ws.buildTree();
  assert.equal(t.jds[0].slug, 'rippling-sde2');
  assert.equal(t.jds[0].fit, 8);
});

ok('score machine block parses + validates (defense-in-depth)', () => {
  const md = ws.readFileSafe('scores/v0.md'); // profile-aware read (active profile's workspace)
  const obj = ws.parseMachineBlock(md);
  assert.equal(obj.kind, 'score');
  assert.equal(obj.dimensions.length, 5);
  const r = validateScore(obj);
  assert.equal(r.ok, true, `validation errors: ${JSON.stringify(r.errors)}`);
  // every dimension must cite evidence (the anti-fabrication code layer)
  for (const d of r.fixed.dimensions) assert.ok(d.evidence && d.evidence.length > 0);
  assert.equal(r.fixed.top_fixes.length, 3);
});

ok('analysis machine block validates', () => {
  const md = ws.readFileSafe('jds/rippling-sde2/analysis.md');
  const obj = ws.parseMachineBlock(md);
  const r = validateAnalysis(obj);
  assert.equal(r.ok, true, `validation errors: ${JSON.stringify(r.errors)}`);
});

ok('why-diff parser detects the [[ASK]] gap (anti-fabrication)', () => {
  const md = ws.readFileSafe('resumes/v1/changes.md');
  const entries = ws.parseChangesMd(md);
  assert.equal(entries.length, 7);
  const asks = entries.filter((e) => e.hasAsk);
  assert.equal(asks.length, 1, 'exactly one entry carries an [[ASK]] gap');
  assert.ok(asks[0].after.length > 0, 'ASK entry still has its after-text');
});

console.log(`\nsmoke-test: ${pass}/5 checks passed ✓`);
