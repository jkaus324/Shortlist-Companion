// JobsView — the discovery + apply pipeline.
//
//   Search (ATS boards) → discovered jobs list → Assess fit (vs profile) →
//   Pursue (promote into the JD flow) → Prep application (submit-ready packet).
//
// Local-first + audited egress: the search query is all that leaves the machine,
// only to the three public ATS APIs. The resume never travels here. Applications
// are never auto-submitted — apply-prep assembles a packet the human submits.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { actions, getConfig, getJob } from '../api/client';
import type { JobNode, JobDetail, WorkspaceTree, FitRecommend, Board, CatalogCompany } from '../api/types';
import { useAction } from '../hooks/useAction';
import { toneFor } from '../lib/score';
import { timeAgo, daysSince, STALE_DAYS } from '../lib/time';
import { CompanyCatalog } from '../components/CompanyCatalog';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';

const recommendTone: Record<FitRecommend, 'good' | 'warn' | 'bad'> = {
  pursue: 'good', maybe: 'warn', skip: 'bad',
};

// Sort: scored jobs first (best fit on top), then unscored, stable by company.
function rankJobs(jobs: JobNode[]): JobNode[] {
  return [...jobs].sort((a, b) => {
    const af = a.fit_score, bf = b.fit_score;
    if (af !== null && bf !== null) return bf - af;
    if (af !== null) return -1;
    if (bf !== null) return 1;
    return (a.company || '').localeCompare(b.company || '');
  });
}

export function JobsView({
  tree, claudeOk, hasProfile, onWorkspaceChanged, onGoTailor,
}: {
  tree: WorkspaceTree | null;
  claudeOk: boolean;
  hasProfile: boolean;
  onWorkspaceChanged: () => void;
  onGoTailor: (slug: string) => void;
}) {
  const [keywords, setKeywords] = useState('backend, software engineer');
  const [locations, setLocations] = useState('remote');
  const [catalog, setCatalog] = useState<CatalogCompany[]>([]);
  const [pickBoards, setPickBoards] = useState<Board[]>([]); // per-search company subset
  const [showPicker, setShowPicker] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [busyJob, setBusyJob] = useState<string | null>(null); // job id currently fit/pursue-ing

  const search = useAction();
  const fit = useAction();
  const pursue = useAction();
  const apply = useAction();

  const jobs = useMemo(() => rankJobs(tree?.jobs ?? []), [tree]);
  const active = useMemo(() => jobs.find((j) => j.id === activeId) ?? null, [jobs, activeId]);

  const loadDetail = useCallback(async (id: string) => {
    try { setDetail(await getJob(id)); } catch { setDetail(null); }
  }, []);
  useEffect(() => { if (activeId) void loadDetail(activeId); else setDetail(null); }, [activeId, loadDetail]);

  // Load the catalog + saved company set ALWAYS (independent of prior searches),
  // so the company picker is populated even when a lastSearch exists.
  useEffect(() => {
    getConfig()
      .then((cfg) => {
        setCatalog(cfg.catalog || []);
        setPickBoards(cfg.boards || []); // default the quick-pick to the saved set
        // Only seed keywords/locations from prefs if there's no prior search to echo.
        const ls = tree?.lastSearch;
        if (!(ls?.keywords?.length || ls?.locations?.length)) {
          if (cfg.preferences.search.keywords.length) setKeywords(cfg.preferences.search.keywords.join(', '));
          if (cfg.preferences.search.locations.length) setLocations(cfg.preferences.search.locations.join(', '));
        }
      })
      .catch(() => { /* keep defaults */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Echo a prior search's query into the form when the tree carries one.
  useEffect(() => {
    const ls = tree?.lastSearch;
    if (ls?.keywords?.length) setKeywords(ls.keywords.join(', '));
    if (ls?.locations?.length) setLocations(ls.locations.join(', '));
  }, [tree?.lastSearch]);

  const lastSearch = tree?.lastSearch ?? null;
  const staleDays = daysSince(lastSearch?.at);
  const isStale = staleDays !== null && staleDays >= STALE_DAYS;

  const doSearch = () => {
    search.run((h) => actions.searchJobs({
      keywords: splitCsv(keywords), locations: splitCsv(locations), limit: 40,
      // Pass the picked subset (defaults to the saved set); empty → server uses saved file.
      boards: pickBoards.length ? pickBoards : undefined,
    }, h), { onDone: () => onWorkspaceChanged() });
  };

  const doFit = (id: string) => {
    setBusyJob(id);
    fit.run((h) => actions.fit(id, h), {
      onDone: () => { onWorkspaceChanged(); setBusyJob(null); setActiveId(id); void loadDetail(id); },
    });
  };

  const doPursue = (id: string) => {
    setBusyJob(id);
    pursue.run((h) => actions.pursue(id, h), {
      onDone: (d) => {
        onWorkspaceChanged();
        setBusyJob(null);
        const slug = (d.result as { slug?: string })?.slug;
        if (slug) onGoTailor(slug); // hop to Tailor to build the tailored version
      },
    });
  };

  const last = search.state.done?.result as
    | { returned?: number; matched?: number; boardsSearched?: number; boardsFailed?: number }
    | undefined;

  return (
    <div className="content content--wide">
      <p className="eyebrow">Jobs</p>
      <h1 className="h1">Find roles worth your time</h1>
      <p className="lede">
        Search real openings from company job boards, then let your profile tell you where you
        actually fit — so you spend your energy on the roles you can land, not the whole internet.
      </p>

      {/* ── search form ── */}
      <div className="card mt6">
        <div className="field-grid">
          <label className="field">
            <span className="field-label">Roles / keywords</span>
            <input className="input" value={keywords} onChange={(e) => setKeywords(e.target.value)}
              placeholder="backend, software engineer, java" aria-label="Keywords" />
          </label>
          <label className="field">
            <span className="field-label">Locations</span>
            <input className="input" value={locations} onChange={(e) => setLocations(e.target.value)}
              placeholder="remote, bangalore, india" aria-label="Locations" />
          </label>
        </div>
        {/* company scope — collapsed by default; defaults to the saved set */}
        <div className="jobs-scope mt4">
          <button className="jobs-scope-toggle" onClick={() => setShowPicker((v) => !v)} aria-expanded={showPicker}>
            <Icon name="arrow" size={12} style={{ transform: showPicker ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' }} />
            <span>Companies</span>
            <span className="jobs-scope-count">{pickBoards.length} selected</span>
          </button>
          {showPicker ? (
            <div className="jobs-scope-body">
              <CompanyCatalog catalog={catalog} selected={pickBoards} onChange={setPickBoards} compact />
              <div className="micro" style={{ marginTop: 'var(--u2)' }}>
                This narrows just this search. Your durable set lives in <strong>Settings</strong>.
              </div>
            </div>
          ) : null}
        </div>

        <div className="row mt4" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="micro">
            Searching <strong>{pickBoards.length}</strong> compan{pickBoards.length === 1 ? 'y' : 'ies'} · Greenhouse · Lever · Ashby · Amazon.
          </span>
          <button className="btn btn--primary" disabled={search.state.status === 'running' || !splitCsv(keywords).length} onClick={doSearch}>
            <Icon name="tailor" size={14} /> Search
          </button>
        </div>
      </div>

      {/* freshness: how old is the saved job data (never auto-fetches) */}
      {lastSearch?.at && search.state.status !== 'running' ? (
        isStale ? (
          <div className="callout callout--warn home-stale mt4">
            <div>
              <Icon name="alert" size={14} /> Your job data is <strong>{staleDays} days old</strong> — openings change fast.
            </div>
            <button className="btn btn--sm btn--primary" onClick={doSearch}>
              <Icon name="tailor" size={13} /> Refresh search
            </button>
          </div>
        ) : (
          <p className="micro mt4">Job data fetched {timeAgo(lastSearch.at)}.</p>
        )
      ) : null}

      {search.state.status === 'running' ? <Progress message={search.state.message} /> : null}
      {search.state.status === 'error' && search.state.error ? <FallbackError error={search.state.error} /> : null}
      {last ? (
        <p className="micro mt4">
          Found <strong>{last.matched}</strong> match{last.matched === 1 ? '' : 'es'} across {last.boardsSearched} boards
          {last.boardsFailed ? ` (${last.boardsFailed} board${last.boardsFailed > 1 ? 's' : ''} unreachable)` : ''} · showing {last.returned}.
        </p>
      ) : null}

      {!hasProfile ? (
        <div className="callout mt6">
          <Icon name="alert" size={14} /> Run a <strong>Deep-dive</strong> first — fit scoring reads your{' '}
          <code>profile.md</code>. Without it, fit falls back to just your resume.
        </div>
      ) : null}

      {/* ── discovered jobs ── */}
      {jobs.length ? (
        <>
          <h2 className="h2">Discovered jobs</h2>
          <div className="jobs-list">
            {jobs.map((j) => (
              <JobRow
                key={j.id}
                job={j}
                busy={busyJob === j.id}
                claudeOk={claudeOk}
                onFit={() => doFit(j.id)}
                onPursue={() => doPursue(j.id)}
                onOpen={() => setActiveId(activeId === j.id ? null : j.id)}
                expanded={activeId === j.id}
              />
            ))}
          </div>
        </>
      ) : search.state.status !== 'running' ? (
        <Empty title="No jobs discovered yet">
          Search the boards above. Add the companies you&rsquo;d actually work at to
          <code> data/job-boards.yaml</code>.
        </Empty>
      ) : null}

      {(fit.state.status === 'error' && fit.state.error) ? <FallbackError error={fit.state.error} /> : null}
      {(pursue.state.status === 'error' && pursue.state.error) ? <FallbackError error={pursue.state.error} /> : null}

      {/* ── active job detail (fit verdict) ── */}
      {active && detail?.fit ? (
        <FitDetail job={active} detail={detail} claudeOk={claudeOk}
          onPursue={() => doPursue(active.id)} busy={busyJob === active.id}
          applyState={apply.state} onApplyPrep={(slug) => apply.run((h) => actions.applyPrep(slug, h), { onDone: () => onWorkspaceChanged() })} />
      ) : null}
    </div>
  );
}

function JobRow({
  job, busy, claudeOk, onFit, onPursue, onOpen, expanded,
}: {
  job: JobNode; busy: boolean; claudeOk: boolean;
  onFit: () => void; onPursue: () => void; onOpen: () => void; expanded: boolean;
}) {
  const scored = job.fit_score !== null;
  const rec = job.recommend ?? null;
  return (
    <div className={`job-row${expanded ? ' job-row--open' : ''}`}>
      <button className="job-main" onClick={onOpen} aria-expanded={expanded}>
        <div className="job-fit">
          {scored ? (
            <span className={`fit-badge tone-${toneFor(job.fit_score!, 10)}`}><span className="v">{job.fit_score}</span><span className="d">/10</span></span>
          ) : (
            <span className="fit-badge fit-badge--empty" title="Not assessed yet">—</span>
          )}
        </div>
        <div className="job-body">
          <div className="job-title">{job.title}</div>
          <div className="job-meta">
            <span className="job-co">{job.company}</span>
            {job.location ? <span className="job-loc">· {job.location}</span> : null}
            <span className={`src-tag src-${job.source}`}>{job.source}</span>
            {rec ? <span className={`chip chip--${recommendTone[rec]}`}><span className="chip-dot" />{rec}</span> : null}
          </div>
        </div>
      </button>
      <div className="job-actions">
        {job.pursued_slug ? (
          <span className="chip chip--good" title="Already in your JD tracker"><span className="chip-dot" />pursuing</span>
        ) : (
          <>
            <button className="btn btn--sm" disabled={!claudeOk || busy} onClick={onFit}>
              {busy ? '…' : scored ? 'Re-assess' : 'Assess fit'}
            </button>
            <button className="btn btn--sm btn--primary" disabled={busy} onClick={onPursue} title="Add to your JD tracker and tailor a version">
              Pursue
            </button>
          </>
        )}
        <a className="btn btn--sm btn--ghost" href={job.url} target="_blank" rel="noreferrer noopener" title="Open the posting">
          <Icon name="export" size={13} />
        </a>
      </div>
    </div>
  );
}

function FitDetail({
  job, detail, claudeOk, onPursue, busy, applyState, onApplyPrep,
}: {
  job: JobNode; detail: JobDetail; claudeOk: boolean; onPursue: () => void; busy: boolean;
  applyState: ReturnType<typeof useAction>['state']; onApplyPrep: (slug: string) => void;
}) {
  const m = detail.fit!.machine;
  return (
    <div className="card mt8">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div className="eyebrow" style={{ margin: 0 }}>Fit verdict · {job.company}</div>
        {m ? <span className={`chip chip--${recommendTone[m.recommend]}`}><span className="chip-dot" />{m.recommend}</span> : null}
      </div>
      {m?.why ? <p className="sec mt3" style={{ maxWidth: '62ch' }}>{m.why}</p> : null}

      {m?.must_haves?.length ? (
        <div className="mh-list mt4">
          {m.must_haves.map((mh, i) => (
            <div className="mh-row" key={i}>
              <span className={`chip chip--${mh.status === 'met' ? 'good' : mh.status === 'partial' ? 'warn' : 'bad'}`}><span className="chip-dot" />{mh.status}</span>
              <div>
                <div className="mh-req">{mh.requirement}</div>
                {mh.evidence ? <div className="mh-ev">{mh.evidence}</div> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {m?.blockers?.length ? (
        <ul className="flag-list mt4">
          {m.blockers.map((b, i) => <li key={i}><span className="dot"><Icon name="alert" size={14} /></span><span>{b}</span></li>)}
        </ul>
      ) : null}

      <div className="row mt6">
        {job.pursued_slug ? (
          <button className="btn btn--primary" disabled={!claudeOk || applyState.status === 'running'} onClick={() => onApplyPrep(job.pursued_slug!)}>
            Prep application
          </button>
        ) : (
          <button className="btn btn--primary" disabled={busy} onClick={onPursue}>Pursue this role</button>
        )}
        <a className="btn btn--ghost" href={job.url} target="_blank" rel="noreferrer noopener">Open posting ↗</a>
      </div>
      {applyState.status === 'running' ? <Progress message={applyState.message} /> : null}
      {applyState.status === 'error' && applyState.error ? <FallbackError error={applyState.error} /> : null}
      {applyState.status === 'done' ? (
        <p className="micro mt3">Packet written to <code>jds/{job.pursued_slug}/application.md</code>. Open it from the Tailor tab to review and submit.</p>
      ) : null}
    </div>
  );
}

function splitCsv(s: string): string[] {
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}
