// App shell: left nav (Score / Improve / Tailor / Export), top bar with per-tool
// DoctorBanner + version DAG selector, and view routing. All state lives here or
// in workspace files — the dashboard holds no state the files don't.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getDoctor, getTree } from './api/client';
import type { Doctor, WorkspaceTree } from './api/types';
import { Icon } from './components/Icon';
import { DoctorBanner } from './components/DoctorBanner';
import { VersionSelector } from './components/VersionSelector';
import { ScoreView } from './views/ScoreView';
import { DeepDiveView } from './views/DeepDiveView';
import { WhyDiffView } from './views/WhyDiffView';
import { TailorView } from './views/TailorView';
import { JobsView } from './views/JobsView';
import { ExportView } from './views/ExportView';
import { LandingView } from './views/LandingView';
import { HomeView } from './views/HomeView';
import { SettingsView } from './views/SettingsView';
import { ResumeView } from './views/ResumeView';
import { ProfileSwitcher } from './components/ProfileSwitcher';
import { actions } from './api/client';
import { useAction } from './hooks/useAction';

type Nav = 'home' | 'score' | 'resume' | 'improve' | 'tailor' | 'jobs' | 'export' | 'settings';
type ImproveTab = 'deepdive' | 'whydiff';

// Persist "seen the landing" so a returning user with a still-empty workspace
// isn't forced through the intro twice. The "How it works" link ignores this.
const LANDING_SEEN_KEY = 'sc.landing.seen';
const landingSeen = () => {
  try { return localStorage.getItem(LANDING_SEEN_KEY) === '1'; } catch { return false; }
};
const markLandingSeen = () => {
  try { localStorage.setItem(LANDING_SEEN_KEY, '1'); } catch { /* ignore */ }
};

const NAV: { id: Nav; label: string; icon: string; tool: 'claude' | 'typst' }[] = [
  { id: 'home',    label: 'Home',    icon: 'sparkNoop', tool: 'claude' },
  { id: 'score',   label: 'Score',   icon: 'score',   tool: 'claude' },
  { id: 'resume',  label: 'Resume',  icon: 'tailor',  tool: 'typst' },
  { id: 'improve', label: 'Improve', icon: 'improve', tool: 'claude' },
  { id: 'jobs',    label: 'Jobs',    icon: 'tailor',  tool: 'claude' },
  { id: 'tailor',  label: 'Tailor',  icon: 'tailor',  tool: 'claude' },
  { id: 'export',  label: 'Export',  icon: 'export',  tool: 'typst' },
];
// Settings lives at the bottom of the sidebar (config, not part of the loop).
const SETTINGS_NAV: { id: Nav; label: string; icon: string } = { id: 'settings', label: 'Settings', icon: 'tailor' };

export function App() {
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [tree, setTree] = useState<WorkspaceTree | null>(null);
  const [nav, setNav] = useState<Nav>('home');
  const [forceLanding, setForceLanding] = useState(false); // set by the sidebar "How it works" link
  // "Landing dismissed" must live in React state, not be re-read from localStorage
  // during render — otherwise dismissing it (which only writes localStorage) triggers
  // no re-render, and every nav button looks dead on first run.
  const [seen, setSeen] = useState<boolean>(landingSeen());
  const [improveTab, setImproveTab] = useState<ImproveTab>('deepdive');
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [tailorSlug, setTailorSlug] = useState<string | null>(null); // set when hopping from Jobs → Tailor

  const refreshTree = useCallback(async () => {
    try {
      const t = await getTree();
      setTree(t);
      setSelectedVersion((cur) => {
        if (cur !== null && t.resumes.some((r) => r.version === cur)) return cur;
        if (!t.resumes.length) return null;
        return Math.max(...t.resumes.map((r) => r.version)); // default to latest
      });
    } catch { setTree({ resumes: [], jds: [], scores: [], jobs: [], lastSearch: null }); }
  }, []);

  useEffect(() => {
    getDoctor().then(setDoctor).catch(() => setDoctor(null));
    void refreshTree();
  }, [refreshTree]);

  const claudeOk = doctor?.claude.ok ?? true;   // optimistic until doctor resolves
  const typstOk = doctor?.typst.ok ?? true;
  const hasResume = !!tree?.resumes.length;
  const latestVersion = useMemo(
    () => (tree?.resumes.length ? Math.max(...tree.resumes.map((r) => r.version)) : null),
    [tree],
  );
  const activeTool = NAV.find((n) => n.id === nav)?.tool ?? 'claude';

  // First-run: no resume yet AND never dismissed → show the landing. The
  // "How it works" link (forceLanding) shows it anytime, regardless of workspace.
  // Wait for the tree to resolve before deciding, so we don't flash the landing.
  const firstRun = tree !== null && !hasResume && !seen;
  const showLanding = forceLanding || firstRun;

  // After switching people, the whole app must re-scope: reload the tree,
  // reset the selected version, and land on Home for the new person.
  const onProfileSwitched = useCallback(() => {
    setSelectedVersion(null);
    setTailorSlug(null);
    setNav('home');
    setForceLanding(false);
    void refreshTree();
    getDoctor().then(setDoctor).catch(() => setDoctor(null));
  }, [refreshTree]);

  const dismissLanding = () => { markLandingSeen(); setSeen(true); setForceLanding(false); };
  const enterApp = () => { dismissLanding(); setNav('score'); };
  const openLanding = () => setForceLanding(true);

  // One-click job re-search, driven from Home's stale nudge. Uses saved
  // preferences (or the last search's query) so it needs no form.
  const refreshJobs = useAction();
  const doRefreshJobs = () => {
    const ls = tree?.lastSearch;
    const keywords = ls?.keywords?.length ? ls.keywords : ['backend', 'software engineer'];
    const locations = ls?.locations?.length ? ls.locations : ['remote'];
    refreshJobs.run((h) => actions.searchJobs({ keywords, locations, limit: 40 }, h), { onDone: () => void refreshTree() });
  };
  const homeNav = {
    goScore: () => setNav('score'),
    goImprove: (tab: ImproveTab) => { setImproveTab(tab); setNav('improve'); },
    goJobs: () => setNav('jobs'),
    goTailor: () => setNav('tailor'),
    goExport: () => setNav('export'),
    goSettings: () => setNav('settings'),
    onRefreshJobs: doRefreshJobs,
  };

  return (
    <div className="shell">
      <nav className="nav" aria-label="Primary">
        <div className="brand">
          <div className="brand-mark">Shortlist<br /><span className="ember">Companion</span></div>
          <div className="brand-sub">a reading room for your resume</div>
        </div>
        <ProfileSwitcher onSwitched={onProfileSwitched} />
        {NAV.map((n) => (
          <button key={n.id} className="nav-item" aria-current={!showLanding && nav === n.id ? 'page' : undefined} onClick={() => { dismissLanding(); setNav(n.id); }}>
            <span className="nav-tick" aria-hidden="true" />
            <Icon name={n.icon} size={16} />
            <span>{n.label}</span>
          </button>
        ))}
        <div className="nav-spacer" />
        <button className="nav-item" aria-current={!showLanding && nav === 'settings' ? 'page' : undefined} onClick={() => { dismissLanding(); setNav('settings'); }}>
          <span className="nav-tick" aria-hidden="true" />
          <Icon name={SETTINGS_NAV.icon} size={16} />
          <span>{SETTINGS_NAV.label}</span>
        </button>
        <button className="nav-about" onClick={openLanding} aria-current={showLanding ? 'page' : undefined}>
          <Icon name="sparkNoop" size={13} /> How it works
        </button>
        <div className="nav-foot">Local-first. Nothing you upload leaves this machine.</div>
      </nav>

      <div className="main">
        <header className="topbar">
          <span className="topbar-title">
            {showLanding ? 'How it works'
              : nav === 'improve' ? (improveTab === 'deepdive' ? 'Improve · Deep-dive' : 'Improve · Why-diff')
              : nav === 'settings' ? 'Settings'
              : (NAV.find((n) => n.id === nav)?.label ?? 'Home')}
          </span>
          <div className="topbar-spacer" />
          {!showLanding && nav === 'improve' ? (
            <div className="seg-toggle" style={{ margin: 0 }}>
              <button aria-pressed={improveTab === 'deepdive'} onClick={() => setImproveTab('deepdive')}>Deep-dive</button>
              <button aria-pressed={improveTab === 'whydiff'} onClick={() => setImproveTab('whydiff')}>Why-diff</button>
            </div>
          ) : null}
          {/* Version selector is only meaningful on resume-centric tabs. */}
          {!showLanding && tree && nav !== 'home' && nav !== 'settings' && nav !== 'jobs'
            ? <VersionSelector resumes={tree.resumes} selected={selectedVersion} onSelect={setSelectedVersion} /> : null}
        </header>

        {!showLanding && doctor && nav !== 'home' && nav !== 'settings' ? (
          <div style={{ padding: '0 var(--u8)', marginTop: 'var(--u4)' }}>
            <DoctorBanner doctor={doctor} tool={activeTool} />
          </div>
        ) : null}

        <div className="main-scroll">
          {showLanding ? <LandingView onGetStarted={enterApp} /> : null}

          {!showLanding && nav === 'home' ? (
            <HomeView tree={tree} refreshing={refreshJobs.state.status === 'running'} nav={homeNav} />
          ) : null}

          {!showLanding && nav === 'settings' ? (
            <SettingsView onSaved={refreshTree} />
          ) : null}

          {!showLanding && nav === 'score' ? (
            <ScoreView
              version={selectedVersion}
              hasResume={hasResume}
              claudeOk={claudeOk}
              onWorkspaceChanged={refreshTree}
              onImproved={(nv) => { void refreshTree(); setSelectedVersion(nv); setImproveTab('whydiff'); setNav('improve'); }}
            />
          ) : null}

          {!showLanding && nav === 'resume' ? (
            <ResumeView tree={tree} version={selectedVersion} claudeOk={claudeOk} typstOk={typstOk} onWorkspaceChanged={refreshTree} />
          ) : null}

          {!showLanding && nav === 'improve' && improveTab === 'deepdive' ? (
            <DeepDiveView version={selectedVersion} claudeOk={claudeOk} onGoRewrite={() => setImproveTab('whydiff')} />
          ) : null}
          {!showLanding && nav === 'improve' && improveTab === 'whydiff' ? (
            <WhyDiffView
              baseVersion={selectedVersion}
              latestVersion={latestVersion}
              claudeOk={claudeOk}
              onWorkspaceChanged={refreshTree}
              onSelectVersion={setSelectedVersion}
            />
          ) : null}

          {!showLanding && nav === 'jobs' ? (
            <JobsView
              tree={tree}
              claudeOk={claudeOk}
              hasProfile={!!tree?.hasProfile}
              onWorkspaceChanged={refreshTree}
              onGoTailor={(slug) => { setTailorSlug(slug); setNav('tailor'); }}
            />
          ) : null}

          {!showLanding && nav === 'tailor' ? (
            <TailorView tree={tree} baseVersion={selectedVersion} claudeOk={claudeOk} onWorkspaceChanged={refreshTree} initialSlug={tailorSlug} onConsumedSlug={() => setTailorSlug(null)} />
          ) : null}

          {!showLanding && nav === 'export' ? (
            <ExportView tree={tree} selectedVersion={selectedVersion} typstOk={typstOk} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
