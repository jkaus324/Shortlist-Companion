// HomeView — the persistent hub. Shows the user THEIR state (resume versions,
// latest score, jobs found + freshness, pursued applications, profile) and a
// clear map of every feature with what each one does. This is the default view
// once the workspace has any content; the marketing LandingView is first-run
// only. Everything here derives from the workspace tree — no state of its own.
import { useMemo } from 'react';
import type { WorkspaceTree } from '../api/types';
import { Icon } from '../components/Icon';
import { timeAgo, daysSince, STALE_DAYS } from '../lib/time';
import { toneFor } from '../lib/score';

// The full feature set, in loop order. `nav` routes the sidebar; `improveTab`
// deep-links the Improve sub-view. `gated` explains when a step becomes usable.
export interface HomeNav {
  goScore: () => void;
  goImprove: (tab: 'deepdive' | 'whydiff') => void;
  goJobs: () => void;
  goTailor: () => void;
  goExport: () => void;
  goSettings: () => void;
  onRefreshJobs: () => void; // one-click re-search from the stale nudge
}

export function HomeView({ tree, refreshing, nav }: {
  tree: WorkspaceTree | null;
  refreshing: boolean;
  nav: HomeNav;
}) {
  const resumes = tree?.resumes ?? [];
  const scores = tree?.scores ?? [];
  const jobs = tree?.jobs ?? [];
  const jds = tree?.jds ?? [];
  const hasProfile = !!tree?.hasProfile;
  const last = tree?.lastSearch ?? null;

  const latestVersion = resumes.length ? Math.max(...resumes.map((r) => r.version)) : null;
  const latestScore = useMemo(() => {
    if (!scores.length) return null;
    return scores.reduce((a, b) => (b.resumeVersion > a.resumeVersion ? b : a));
  }, [scores]);
  const pursued = jobs.filter((j) => j.pursued_slug).length;
  const appsReady = jds.length; // each jds/<slug> is a role in the apply pipeline
  const staleDays = daysSince(last?.at);
  const isStale = staleDays !== null && staleDays >= STALE_DAYS;

  return (
    <div className="content content--wide">
      <p className="eyebrow">Home</p>
      <h1 className="h1">Your copilot</h1>
      <p className="lede">
        Everything lives as files under <code>workspace/</code>. Here&rsquo;s where you stand and
        everything you can do — work the loop in any order.
      </p>

      {/* ── Your state: the at-a-glance stat strip ── */}
      <div className="home-stats">
        <StatCard
          label="Resume"
          value={latestVersion !== null ? `v${latestVersion}` : '—'}
          sub={resumes.length ? `${resumes.length} version${resumes.length > 1 ? 's' : ''}` : 'none yet'}
          onClick={nav.goScore}
        />
        <StatCard
          label="Latest score"
          value={latestScore?.overall != null ? `${latestScore.overall}/10` : '—'}
          sub={latestScore?.overall != null ? `on v${latestScore.resumeVersion}` : 'not scored'}
          tone={latestScore?.overall != null ? toneFor(latestScore.overall, 10) : undefined}
          onClick={nav.goScore}
        />
        <StatCard
          label="Jobs found"
          value={jobs.length ? String(jobs.length) : '—'}
          sub={last?.at ? `fetched ${timeAgo(last.at)}` : 'never searched'}
          tone={isStale ? 'warn' : undefined}
          onClick={nav.goJobs}
        />
        <StatCard
          label="Pursuing"
          value={pursued ? String(pursued) : '—'}
          sub={appsReady ? `${appsReady} in tracker` : 'none yet'}
          onClick={nav.goTailor}
        />
      </div>

      {/* ── Stale job data nudge (never auto-fetches) ── */}
      {isStale ? (
        <div className="callout callout--warn home-stale">
          <div>
            <Icon name="alert" size={14} /> Your job data is <strong>{staleDays} days old</strong>
            {last?.keywords?.length ? <> (searched “{last.keywords.join(', ')}”)</> : null}. Openings change fast.
          </div>
          <button className="btn btn--sm btn--primary" disabled={refreshing} onClick={nav.onRefreshJobs}>
            <Icon name="tailor" size={13} /> {refreshing ? 'Refreshing…' : 'Refresh search'}
          </button>
        </div>
      ) : null}

      {/* ── Profile nudge ── */}
      {resumes.length && !hasProfile ? (
        <div className="callout home-tip">
          <Icon name="improve" size={14} /> Run a <strong>Deep-dive</strong> to build your{' '}
          <code>profile.md</code> — it powers stronger rewrites and job fit-scoring.
          <button className="linklike" onClick={() => nav.goImprove('deepdive')}>Start deep-dive →</button>
        </div>
      ) : null}

      {/* ── The feature map ── */}
      <h2 className="h2">What you can do</h2>
      <div className="feature-grid">
        <FeatureCard
          icon="score" step="01" title="Score"
          what="An honest screener read of your resume — a verdict in a screener's voice, per-dimension scores, and your top-3 fixes."
          detail="Score against a role profile (SDE, Data Analyst, PM, …) or paste a specific job description to score fit against it."
          cta="Score my resume" onClick={nav.goScore}
          state={latestScore ? `Last: ${latestScore.overall}/10` : 'Not run yet'}
        />
        <FeatureCard
          icon="improve" step="02" title="Improve · Deep-dive"
          what="8–15 targeted questions mine impact you never wrote down, saved to your permanent profile.md."
          detail="This is a conversation — one question at a time. It's what makes every later rewrite specific and true."
          cta="Start deep-dive" onClick={() => nav.goImprove('deepdive')}
          state={hasProfile ? 'Profile built ✓' : 'No profile yet'}
        />
        <FeatureCard
          icon="improve" step="03" title="Improve · Why-diff"
          what="Rewrites your resume into a new version with a side-by-side justification for every single change."
          detail="Never a silent rewrite. Missing facts show as [[ASK]] markers, never invented."
          cta="Rewrite & compare" onClick={() => nav.goImprove('whydiff')}
          state={resumes.length > 1 ? `${resumes.length} versions` : 'v0 only'}
        />
        <FeatureCard
          icon="tailor" step="04" title="Find jobs"
          what="Searches real openings from company boards (Greenhouse · Lever · Ashby), then ranks each by fit against your profile: pursue / maybe / skip."
          detail="Only your search query leaves the machine — never your resume. You curate which companies it searches in Settings."
          cta="Find jobs" onClick={nav.goJobs}
          state={jobs.length ? `${jobs.length} found · ${timeAgo(last?.at) || 'unknown'}` : 'None yet'}
        />
        <FeatureCard
          icon="tailor" step="05" title="Tailor & apply-prep"
          what="For a chosen role: gap analysis + fit score, a tailored resume version, cover note, screening answers — bundled into a submit-ready packet."
          detail="Nothing is auto-submitted. You review every field and click submit yourself."
          cta="Open tracker" onClick={nav.goTailor}
          state={appsReady ? `${appsReady} role${appsReady > 1 ? 's' : ''}` : 'None yet'}
        />
        <FeatureCard
          icon="export" step="06" title="Export"
          what="Renders any version to an ATS-safe PDF: single column, no tables or graphics, standard fonts."
          detail="A file that parses cleanly on the other side."
          cta="Export PDF" onClick={nav.goExport}
          state={resumes.length ? 'Ready' : 'Need a resume'}
        />
      </div>

      {/* ── Make it yours ── */}
      <h2 className="h2">Make it yours</h2>
      <div className="home-settings-row" onClick={nav.goSettings} role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') nav.goSettings(); }}>
        <div>
          <div className="home-settings-title"><Icon name="tailor" size={14} /> Settings</div>
          <div className="sec">
            Curate the company job boards you search, set your default search keywords &amp; locations,
            and pick your default scoring role. All written to editable files under <code>data/</code>.
          </div>
        </div>
        <Icon name="arrow" size={18} />
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, tone, onClick }: {
  label: string; value: string; sub: string; tone?: 'good' | 'warn' | 'bad'; onClick?: () => void;
}) {
  return (
    <button className="stat-card" onClick={onClick}>
      <div className="stat-label">{label}</div>
      <div className={`stat-value${tone ? ` tone-${tone}` : ''}`}>{value}</div>
      <div className="stat-sub">{sub}</div>
    </button>
  );
}

function FeatureCard({ icon, step, title, what, detail, cta, onClick, state }: {
  icon: string; step: string; title: string; what: string; detail: string;
  cta: string; onClick: () => void; state: string;
}) {
  return (
    <div className="feature-card">
      <div className="feature-head">
        <span className="feature-step">{step}</span>
        <span className="feature-icon"><Icon name={icon} size={16} /></span>
        <span className="feature-title">{title}</span>
      </div>
      <p className="feature-what">{what}</p>
      <p className="feature-detail">{detail}</p>
      <div className="feature-foot">
        <button className="btn btn--sm" onClick={onClick}>{cta}</button>
        <span className="feature-state">{state}</span>
      </div>
    </div>
  );
}
