// Tailor + JD tracker. Paste JD text OR url (compile-jd) → Tailor → analysis:
// fit badge (tabular), must-haves met/partial/missing chips, gaps, missing-signals.
// JD tracker board with drag-to-PATCH status. Buttons to generate cover-note +
// screening-answers, rendered when present.
import { useCallback, useEffect, useState } from 'react';
import { actions, getJd, setJdStage } from '../api/client';
import type { JdDetail, JdNode, JdStage, WorkspaceTree, MustHaveStatus } from '../api/types';
import { useAction } from '../hooks/useAction';
import { toneFor } from '../lib/score';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';
import { ReportFooter } from '../components/ReportFooter';

const STAGES: JdStage[] = ['tailored', 'applied', 'shortlisted', 'rejected'];
const statusTone: Record<MustHaveStatus, 'good' | 'warn' | 'bad'> = { met: 'good', partial: 'warn', missing: 'bad' };

export function TailorView({
  tree, baseVersion, claudeOk, onWorkspaceChanged, initialSlug, onConsumedSlug,
}: {
  tree: WorkspaceTree | null;
  baseVersion: number | null;
  claudeOk: boolean;
  onWorkspaceChanged: () => void;
  initialSlug?: string | null;       // set when arriving from the Jobs tab
  onConsumedSlug?: () => void;
}) {
  const [mode, setMode] = useState<'text' | 'url'>('text');
  const [jdText, setJdText] = useState('');
  const [jdUrl, setJdUrl] = useState('');
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<JdDetail | null>(null);
  const compile = useAction();
  const tailor = useAction();
  const cover = useAction();
  const screening = useAction();
  const applyPrep = useAction();

  const loadDetail = useCallback(async (slug: string) => {
    try { setDetail(await getJd(slug)); } catch { setDetail(null); }
  }, []);

  useEffect(() => { if (activeSlug) void loadDetail(activeSlug); }, [activeSlug, loadDetail]);

  // When the Jobs tab hands us a pursued slug, open it directly.
  useEffect(() => {
    if (initialSlug) { setActiveSlug(initialSlug); void loadDetail(initialSlug); onConsumedSlug?.(); }
  }, [initialSlug, loadDetail, onConsumedSlug]);

  const doCompile = () => {
    const input = mode === 'text' ? { text: jdText } : { url: jdUrl };
    compile.run((h) => actions.compileJd(input, h), {
      onDone: (d) => {
        onWorkspaceChanged();
        const slug = (d.result as { slug?: string })?.slug ?? (d as { slug?: string }).slug;
        if (slug) { setActiveSlug(slug); void loadDetail(slug); }
      },
    });
  };
  const doTailor = () => {
    if (!activeSlug || baseVersion === null) return;
    tailor.run((h) => actions.tailor(activeSlug, baseVersion, h), {
      onDone: () => { onWorkspaceChanged(); void loadDetail(activeSlug); },
    });
  };

  return (
    <div className="content content--wide">
      <p className="eyebrow">Tailor</p>
      <h1 className="h1">Aim at one job</h1>
      <p className="lede">
        Paste the job description. See exactly where you fit, where you&rsquo;re thin, and what to
        foreground — then tailor a version aimed at this role.
      </p>

      <div className="seg-toggle" role="group" aria-label="JD input mode">
        <button aria-pressed={mode === 'text'} onClick={() => setMode('text')}>Paste text</button>
        <button aria-pressed={mode === 'url'} onClick={() => setMode('url')}>From URL</button>
      </div>

      {mode === 'text' ? (
        <textarea className="textarea" placeholder="Paste the full job description here…" value={jdText} onChange={(e) => setJdText(e.target.value)} aria-label="Job description text" />
      ) : (
        <div className="jd-input-row">
          <input className="input" type="url" placeholder="https://…/job-posting" value={jdUrl} onChange={(e) => setJdUrl(e.target.value)} aria-label="Job description URL" />
        </div>
      )}
      <div className="row mt6">
        <button className="btn btn--primary" disabled={!claudeOk || (mode === 'text' ? !jdText.trim() : !jdUrl.trim())} onClick={doCompile}>
          <Icon name="tailor" size={14} /> Compile JD
        </button>
        {activeSlug ? (
          <button className="btn" disabled={!claudeOk || baseVersion === null || tailor.state.status === 'running'} onClick={doTailor}>
            Tailor v{baseVersion} → {activeSlug}
          </button>
        ) : null}
      </div>

      {compile.state.status === 'running' ? <Progress message={compile.state.message} /> : null}
      {compile.state.status === 'error' && compile.state.error ? <FallbackError error={compile.state.error} /> : null}
      {tailor.state.status === 'running' ? <Progress message={tailor.state.message} tokens={tailor.state.tokens} /> : null}
      {tailor.state.status === 'error' && tailor.state.error ? <FallbackError error={tailor.state.error} /> : null}

      {detail?.machine ? <Analysis detail={detail} /> : null}

      {detail ? (
        <div className="row mt8">
          <button className="btn" disabled={!claudeOk} onClick={() => activeSlug && cover.run((h) => actions.coverNote(activeSlug, h), { onDone: () => loadDetail(activeSlug) })}>Generate cover note</button>
          <button className="btn" disabled={!claudeOk} onClick={() => activeSlug && screening.run((h) => actions.screening(activeSlug, h), { onDone: () => loadDetail(activeSlug) })}>Generate screening answers</button>
          <button className="btn btn--primary" disabled={!claudeOk || applyPrep.state.status === 'running'} onClick={() => activeSlug && applyPrep.run((h) => actions.applyPrep(activeSlug, h), { onDone: () => loadDetail(activeSlug) })}>Prep application</button>
        </div>
      ) : null}
      {cover.state.status === 'error' && cover.state.error ? <FallbackError error={cover.state.error} /> : null}
      {screening.state.status === 'error' && screening.state.error ? <FallbackError error={screening.state.error} /> : null}
      {applyPrep.state.status === 'running' ? <Progress message={applyPrep.state.message} tokens={applyPrep.state.tokens} /> : null}
      {applyPrep.state.status === 'error' && applyPrep.state.error ? <FallbackError error={applyPrep.state.error} /> : null}
      {detail?.coverNote ? <Doc title="Cover note" body={detail.coverNote} /> : null}
      {detail?.screeningAnswers ? <Doc title="Screening answers" body={detail.screeningAnswers} /> : null}
      {detail?.application ? <Doc title="Application packet" body={detail.application} /> : null}

      <h2 className="h2">JD tracker</h2>
      <Board jds={tree?.jds ?? []} onOpen={(s) => setActiveSlug(s)} onWorkspaceChanged={onWorkspaceChanged} />
    </div>
  );
}

function Analysis({ detail }: { detail: JdDetail }) {
  const m = detail.machine!;
  const tone = toneFor(m.fit_score, 10);
  return (
    <>
      <div className="card mt8" style={{ display: 'flex', gap: 'var(--u8)', alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>Fit</div>
          <div className={`fit-badge tone-${tone}`} style={{ marginTop: 4 }}><span className="v">{m.fit_score}</span><span className="d">/ 10</span></div>
        </div>
        <div className="sec" style={{ maxWidth: '46ch' }}>
          {m.missing_signals.length ? `${m.missing_signals.length} signal${m.missing_signals.length > 1 ? 's' : ''} the JD wants that your resume doesn't show yet.` : 'The resume covers the signals this JD asks for.'}
        </div>
      </div>

      <h2 className="h2">Must-haves</h2>
      <div className="mh-list card">
        {m.must_haves.map((mh, i) => (
          <div className="mh-row" key={i}>
            <span className={`chip chip--${statusTone[mh.status]}`}><span className="chip-dot" />{mh.status}</span>
            <div>
              <div className="mh-req">{mh.requirement}</div>
              {mh.evidence ? <div className="mh-ev">{mh.evidence}</div> : null}
            </div>
          </div>
        ))}
      </div>

      {m.gaps_to_close.length ? (<><h2 className="h2">Gaps to close</h2><ol className="fix-list">{m.gaps_to_close.map((g, i) => <li key={i}><span>{g}</span></li>)}</ol></>) : null}
      {m.missing_signals.length ? (<><h2 className="h2">Missing signals</h2><ul className="flag-list">{m.missing_signals.map((s, i) => <li key={i}><span className="dot"><Icon name="alert" size={14} /></span><span>{s}</span></li>)}</ul></>) : null}
      <ReportFooter />
    </>
  );
}

function Doc({ title, body }: { title: string; body: string }) {
  return (
    <div className="card mt6">
      <div className="eyebrow" style={{ margin: '0 0 var(--u3)' }}>{title}</div>
      <div style={{ whiteSpace: 'pre-wrap', color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.6 }}>{body}</div>
    </div>
  );
}

function Board({ jds, onOpen, onWorkspaceChanged }: { jds: JdNode[]; onOpen: (slug: string) => void; onWorkspaceChanged: () => void }) {
  const [dragSlug, setDragSlug] = useState<string | null>(null);
  const [hotCol, setHotCol] = useState<JdStage | null>(null);
  const [local, setLocal] = useState<JdNode[]>(jds);
  useEffect(() => setLocal(jds), [jds]);

  const drop = async (stage: JdStage) => {
    setHotCol(null);
    if (!dragSlug) return;
    const slug = dragSlug; setDragSlug(null);
    setLocal((ls) => ls.map((j) => (j.slug === slug ? { ...j, stage } : j))); // optimistic
    try { await setJdStage(slug, stage); onWorkspaceChanged(); }
    catch { setLocal(jds); } // revert on failure
  };

  if (!local.length) return <Empty title="No jobs tracked yet">Compile a JD above to start the board.</Empty>;

  return (
    <div className="board">
      {STAGES.map((stage) => {
        const cards = local.filter((j) => j.stage === stage);
        return (
          <div
            key={stage}
            className={`col${hotCol === stage ? ' drop-hot' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setHotCol(stage); }}
            onDragLeave={() => setHotCol((c) => (c === stage ? null : c))}
            onDrop={() => drop(stage)}
          >
            <div className="col-head"><span>{stage}</span><span className="col-count">{cards.length}</span></div>
            {cards.map((j) => (
              <div
                key={j.slug}
                className={`jd-card${dragSlug === j.slug ? ' dragging' : ''}`}
                draggable
                onDragStart={() => setDragSlug(j.slug)}
                onDragEnd={() => setDragSlug(null)}
                onClick={() => onOpen(j.slug)}
                role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') onOpen(j.slug); }}
                aria-label={`${j.company} — ${j.role}, ${j.stage}`}
              >
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="co">{j.company || j.slug}</span>
                  {j.fit !== null ? <span className={`fit-badge tone-${toneFor(j.fit, 10)}`} style={{ fontSize: 13 }}><span className="v" style={{ fontSize: 14 }}>{j.fit}</span><span className="d">/10</span></span> : null}
                </div>
                <div className="role">{j.role}</div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
