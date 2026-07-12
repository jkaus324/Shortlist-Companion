// SettingsView — in-app customization that writes back to data/*.yaml.
//
//   Job boards      → data/job-boards.yaml   (which companies discovery searches)
//   Search defaults → data/preferences.yaml  (keywords/locations pre-filled on Jobs)
//   Default role    → data/preferences.yaml  (which rubric the Score tab selects)
//
// Local-first file-contract: this is just a friendlier editor for files you can
// also edit by hand. Saves are explicit; nothing is written as you type.
import { useEffect, useState } from 'react';
import { getConfig, getRubrics, saveBoards, savePreferences } from '../api/client';
import type { Board, CatalogCompany, Preferences, RubricInfo } from '../api/types';
import { CompanyCatalog } from '../components/CompanyCatalog';
import { Icon } from '../components/Icon';

export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [catalog, setCatalog] = useState<CatalogCompany[]>([]);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [rubrics, setRubrics] = useState<RubricInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingBoards, setSavingBoards] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [boardsMsg, setBoardsMsg] = useState<string | null>(null);
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getConfig(), getRubrics()])
      .then(([cfg, r]) => { setBoards(cfg.boards); setCatalog(cfg.catalog || []); setPrefs(cfg.preferences); setRubrics(r.rubrics); })
      .catch(() => { /* leave empty; UI shows the empty states */ })
      .finally(() => setLoading(false));
  }, []);

  const persistBoards = async () => {
    setSavingBoards(true); setBoardsMsg(null);
    try {
      const res = await saveBoards(boards);
      setBoards(res.boards);
      setBoardsMsg(`Saved ${res.boards.length} compan${res.boards.length === 1 ? 'y' : 'ies'}. Next search uses this set.`);
      onSaved();
    } catch (e) {
      setBoardsMsg((e as Error).message || 'Could not save boards.');
    } finally { setSavingBoards(false); }
  };

  const persistPrefs = async () => {
    if (!prefs) return;
    setSavingPrefs(true); setPrefsMsg(null);
    try {
      const res = await savePreferences(prefs);
      setPrefs(res.preferences);
      setPrefsMsg('Preferences saved.');
      onSaved();
    } catch (e) {
      setPrefsMsg((e as Error).message || 'Could not save preferences.');
    } finally { setSavingPrefs(false); }
  };

  if (loading) return <div className="content"><p className="lede">Loading settings…</p></div>;

  return (
    <div className="content content--wide">
      <p className="eyebrow">Settings</p>
      <h1 className="h1">Make it yours</h1>
      <p className="lede">
        These write to editable files under <code>data/</code>. Everything here is optional —
        the app works with the defaults, and you can hand-edit the files anytime.
      </p>

      {/* ── Companies to search ── */}
      <h2 className="h2">Companies to search</h2>
      <p className="sec">
        Pick the companies job discovery searches — this set <em>is</em> your search universe.
        Toggle from the catalog, filter by category, or add any company not listed.
        <span className="micro"> → <code>data/job-boards.yaml</code></span>
      </p>

      <div className="card">
        <CompanyCatalog catalog={catalog} selected={boards} onChange={(next) => { setBoards(next); setBoardsMsg(null); }} />
        <div className="row mt4" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          {boardsMsg ? <span className="micro">{boardsMsg}</span> : <span />}
          <button className="btn btn--primary" onClick={persistBoards} disabled={savingBoards}>
            {savingBoards ? 'Saving…' : 'Save companies'}
          </button>
        </div>
      </div>

      {/* ── Search defaults + default role ── */}
      {prefs ? (
        <>
          <h2 className="h2">Search &amp; scoring defaults</h2>
          <p className="sec">Pre-fills the Jobs search form and picks your default scoring role.
            <span className="micro"> → <code>data/preferences.yaml</code></span></p>

          <div className="card">
            <div className="field-grid">
              <label className="field">
                <span className="field-label">Default keywords</span>
                <input className="input" value={prefs.search.keywords.join(', ')}
                  onChange={(e) => setPrefs({ ...prefs, search: { ...prefs.search, keywords: splitCsv(e.target.value) } })}
                  placeholder="backend, software engineer, java" />
              </label>
              <label className="field">
                <span className="field-label">Default locations</span>
                <input className="input" value={prefs.search.locations.join(', ')}
                  onChange={(e) => setPrefs({ ...prefs, search: { ...prefs.search, locations: splitCsv(e.target.value) } })}
                  placeholder="remote, bangalore, india" />
              </label>
            </div>

            <div className="field mt4">
              <span className="field-label">Default scoring role</span>
              <div className="chip-row">
                {rubrics.map((r) => (
                  <button key={r.id} title={r.persona}
                    className={`chip${prefs.default_rubric === r.id ? ' chip--on' : ''}`}
                    onClick={() => setPrefs({ ...prefs, default_rubric: r.id })}>
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="row mt4" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              {prefsMsg ? <span className="micro">{prefsMsg}</span> : <span />}
              <button className="btn btn--primary" onClick={persistPrefs} disabled={savingPrefs}>
                {savingPrefs ? 'Saving…' : 'Save preferences'}
              </button>
            </div>
          </div>
        </>
      ) : null}

      <div className="callout mt6">
        <Icon name="terminal" size={14} /> Prefer the terminal? These are plain YAML —
        edit <code>data/job-boards.yaml</code> and <code>data/preferences.yaml</code> directly and the app picks it up.
      </div>
    </div>
  );
}

function splitCsv(s: string): string[] {
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}
