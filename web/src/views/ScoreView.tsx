// Upload + Score. Drag-drop upload → SSE progress → render the score report:
// big overall in mono/tabular, per-dimension score cards, screener verdict,
// top-3 fixes, red flags. Semantic colors from tokens.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getConfig, getRubrics, getScore, uploadResume, actions } from '../api/client';
import type { RubricInfo, ScoreDoc } from '../api/types';
import { useAction } from '../hooks/useAction';
import { toneFor, bandLabel, dimensionLabel } from '../lib/score';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';
import { SkeletonBlock } from '../components/Skeleton';
import { ReportFooter } from '../components/ReportFooter';
import { MarketPanel } from '../components/MarketPanel';

export function ScoreView({
  version, hasResume, claudeOk, onWorkspaceChanged, onImproved,
}: {
  version: number | null;
  hasResume: boolean;
  claudeOk: boolean;
  onWorkspaceChanged: () => void;
  onImproved: (newVersion: number) => void; // hop to the why-diff after a rewrite
}) {
  const [doc, setDoc] = useState<ScoreDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [hot, setHot] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useAction();
  const score = useAction();
  const improve = useAction(); // "apply these suggestions" → rewrite → new version

  // ── scoring target: a role-profile rubric, or a specific pasted JD ──
  const [rubrics, setRubrics] = useState<RubricInfo[]>([]);
  const [targetMode, setTargetMode] = useState<'role' | 'jd'>('role');
  const [rubricId, setRubricId] = useState<string>('sde-switcher');
  const [jdText, setJdText] = useState('');

  useEffect(() => {
    // Load rubrics + the user's default-rubric preference together, so the
    // Score tab opens on the role they chose in Settings.
    Promise.all([getRubrics(), getConfig().catch(() => null)])
      .then(([r, cfg]) => {
        setRubrics(r.rubrics);
        const pref = cfg?.preferences?.default_rubric;
        if (pref && r.rubrics.some((x) => x.id === pref)) setRubricId(pref);
        else if (r.rubrics.length && !r.rubrics.some((x) => x.id === rubricId)) setRubricId(r.rubrics[0].id);
      })
      .catch(() => setRubrics([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadScore = useCallback(async (v: number) => {
    setLoading(true); setLoadErr(null);
    try { setDoc(await getScore(v)); }
    catch (e) { setDoc(null); setLoadErr((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  // load the score for the selected version when it changes
  const shownVersion = useRef<number | null>(null);
  if (version !== null && version !== shownVersion.current && hasResume) {
    shownVersion.current = version;
    void loadScore(version);
  }

  const doUpload = (file: File) => {
    upload.run((h) => uploadResume(file, h), { onDone: () => { onWorkspaceChanged(); } });
  };
  const jdReady = targetMode === 'jd' && jdText.trim().length > 40;
  const canScore = claudeOk && version !== null && score.state.status !== 'running'
    && (targetMode === 'role' ? !!rubricId : jdReady);

  const runScore = () => {
    if (version === null || !canScore) return;
    const target = targetMode === 'jd' ? { jdText: jdText.trim() } : { rubricId };
    score.run((h) => actions.score(version, target, h), { onDone: () => { onWorkspaceChanged(); void loadScore(version); } });
  };

  // "Apply these suggestions" → rewrite from the scored version using the
  // score's top-3 fixes (the rewrite action already reads them), producing a new
  // version + why-diff. Honest by construction: pulls only from profile/resume,
  // marks anything missing as [[ASK]] — never invents a metric to hit the fixes.
  const applySuggestions = () => {
    if (version === null || improve.state.status === 'running') return;
    improve.run((h) => actions.rewrite(version, h), {
      onDone: (d) => {
        onWorkspaceChanged();
        const nv = (d.result as { newVersion?: number })?.newVersion;
        if (typeof nv === 'number') onImproved(nv);
      },
    });
  };

  const targetChooser = (
    <div className="target-chooser card">
      <div className="seg-toggle">
        <button aria-pressed={targetMode === 'role'} onClick={() => setTargetMode('role')}>A role profile</button>
        <button aria-pressed={targetMode === 'jd'} onClick={() => setTargetMode('jd')}>A specific job</button>
      </div>
      {targetMode === 'role' ? (
        <>
          <div className="micro" style={{ marginTop: 'var(--u3)' }}>Score against the bar for a target role.</div>
          <div className="chip-row">
            {rubrics.map((r) => (
              <button
                key={r.id}
                className={`chip${rubricId === r.id ? ' chip--on' : ''}`}
                onClick={() => setRubricId(r.id)}
                title={r.persona}
              >
                {r.label}
              </button>
            ))}
            {!rubrics.length ? <span className="micro">No role profiles found in rubrics/.</span> : null}
          </div>
          {rubrics.find((r) => r.id === rubricId)?.persona ? (
            <div className="micro target-persona">{rubrics.find((r) => r.id === rubricId)!.persona}</div>
          ) : null}
          <MarketPanel
            roleId={rubricId}
            roleLabel={rubrics.find((r) => r.id === rubricId)?.label ?? rubricId}
            keywords={[rubrics.find((r) => r.id === rubricId)?.label ?? rubricId]}
            claudeOk={claudeOk}
          />
        </>
      ) : (
        <>
          <div className="micro" style={{ marginTop: 'var(--u3)' }}>
            Paste the job description — your resume is judged for fit against this exact posting.
          </div>
          <textarea
            className="jd-input"
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste the full job description here…"
            rows={6}
          />
          {targetMode === 'jd' && !jdReady ? (
            <div className="micro">Paste a bit more of the JD to enable scoring.</div>
          ) : null}
        </>
      )}
    </div>
  );

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setHot(false);
    const f = e.dataTransfer.files?.[0];
    if (f) doUpload(f);
  };

  // ── No resume at all: the upload dropzone is the whole view ──
  if (!hasResume && upload.state.status !== 'running') {
    return (
      <div className="content">
        <p className="eyebrow">Step 1</p>
        <h1 className="h1">Get judged, honestly.</h1>
        <p className="lede">
          Drop your resume in. A senior screener reads it and tells you — plainly —
          what is working and what is quietly costing you callbacks. Nothing leaves this machine.
        </p>
        <div
          className={`dropzone${hot ? ' hot' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setHot(true); }}
          onDragLeave={() => setHot(false)}
          onDrop={onDrop}
          onClick={() => fileInput.current?.click()}
          role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.current?.click(); }}
          aria-label="Upload resume"
        >
          <div className="dz-title">Drop your resume here</div>
          <div className="dz-sub">PDF, DOCX, or Markdown · or click to choose a file</div>
        </div>
        <input ref={fileInput} type="file" accept=".pdf,.docx,.md,.markdown" className="sr-only"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) doUpload(f); }} />
        {upload.state.status === 'error' && upload.state.error ? <FallbackError error={upload.state.error} /> : null}
      </div>
    );
  }

  return (
    <div className="content">
      <p className="eyebrow">Score · v{version ?? 0}</p>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1 className="h1">The read on your resume</h1>
        <button className="btn btn--primary" disabled={!canScore} onClick={runScore}>
          <Icon name="score" size={14} /> {doc ? 'Re-score' : 'Score this version'}
        </button>
      </div>

      {targetChooser}

      {upload.state.status === 'running' ? <Progress message={upload.state.message} /> : null}
      {score.state.status === 'running' ? <Progress message={score.state.message} tokens={score.state.tokens} /> : null}
      {score.state.status === 'error' && score.state.error ? <FallbackError error={score.state.error} /> : null}
      {upload.state.status === 'error' && upload.state.error ? <FallbackError error={upload.state.error} /> : null}

      {loading ? <div className="mt6"><SkeletonBlock /></div> : null}

      {!loading && !doc && loadErr ? (
        <Empty title="Not scored yet">
          This version has no score report. Click <b>Score this version</b> to run the rubric.
        </Empty>
      ) : null}

      {doc ? (
        <ScoreReport
          doc={doc}
          canImprove={claudeOk && version !== null}
          improving={improve.state.status === 'running'}
          improveState={improve.state}
          onApply={applySuggestions}
        />
      ) : null}
    </div>
  );
}

function ScoreReport({
  doc, canImprove, improving, improveState, onApply,
}: {
  doc: ScoreDoc;
  canImprove: boolean;
  improving: boolean;
  improveState: ReturnType<typeof useAction>['state'];
  onApply: () => void;
}) {
  const m = doc.machine;
  const overallTone = toneFor(m.overall, 10);
  return (
    <>
      <div className="card score-card mt6" style={{ display: 'flex', alignItems: 'center', gap: 'var(--u8)', flexWrap: 'wrap' }}>
        <div className="score-hero-wrap">
          <div className="score-hero">
            <span className={`val tone-${overallTone}`}>{m.overall}</span>
            <span className="den">/ 10</span>
          </div>
          <div className="score-rail" aria-hidden="true">
            <span style={{ width: `${Math.round((m.overall / 10) * 100)}%`, background: `var(--${overallTone})` }} />
          </div>
        </div>
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>Overall · {bandLabel(m.overall, 10)}</div>
          <div className="sec" style={{ maxWidth: '48ch', marginTop: 6 }}>
            {m.ask_placeholders > 0
              ? <>There are <span className="num">{m.ask_placeholders}</span> gaps the deep-dive can fill for a stronger rewrite.</>
              : 'No blocking gaps — a rewrite can proceed cleanly.'}
          </div>
        </div>
      </div>

      {m.verdict_voice ? (
        <div className="verdict">
          <div className="who">In the screener&rsquo;s words</div>
          <p>{m.verdict_voice.trim()}</p>
        </div>
      ) : null}

      <h2 className="h2">Dimension by dimension</h2>
      <div className="dim-list">
        {m.dimensions.map((d) => {
          const t = toneFor(d.score, d.max);
          const pct = Math.round((d.score / d.max) * 100);
          return (
            <div className="dim" key={d.id}>
              <div className="dim-score">
                <div><span className={`num-big tone-${t}`}>{d.score}</span><span className="num-max"> / {d.max}</span></div>
                <div className="meter"><span style={{ width: `${pct}%`, background: `var(--${t})` }} /></div>
              </div>
              <div>
                <div className="dim-title">{dimensionLabel(d.id, d.label)}</div>
                <div className="dim-band">{bandLabel(d.score, d.max)}</div>
                {d.evidence ? <div className="evidence">{d.evidence}</div> : null}
                <div className="dim-fix"><b>Fix.</b> {d.fix}</div>
              </div>
            </div>
          );
        })}
      </div>

      <h2 className="h2">Top 3 fixes</h2>
      <ol className="fix-list">
        {m.top_fixes.map((f, i) => <li key={i}><span>{f}</span></li>)}
      </ol>

      {/* One-click: apply these fixes into a new resume version + why-diff. */}
      <div className="apply-fixes card">
        <div>
          <div className="apply-fixes-title">Apply these suggestions</div>
          <div className="micro">
            Rewrites your resume into a new version addressing the fixes above — with a side-by-side
            why-diff for every change. Missing facts become <code>[[ASK]]</code> prompts, never invented.
          </div>
        </div>
        <button className="btn btn--primary" disabled={!canImprove || improving} onClick={onApply}>
          <Icon name="improve" size={14} /> {improving ? 'Rewriting…' : 'Apply & build updated resume'}
        </button>
      </div>
      {improving ? <Progress message={improveState.message} tokens={improveState.tokens} /> : null}
      {improveState.status === 'error' && improveState.error ? <FallbackError error={improveState.error} /> : null}

      {m.red_flags.length ? (
        <>
          <h2 className="h2">Red flags</h2>
          <ul className="flag-list">
            {m.red_flags.map((f, i) => (
              <li key={i}><span className="dot"><Icon name="alert" size={14} /></span><span>{f}</span></li>
            ))}
          </ul>
        </>
      ) : null}

      <ReportFooter />
    </>
  );
}
