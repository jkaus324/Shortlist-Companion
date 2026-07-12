// CompanyCatalog — the searchable, category-filtered, click-to-select company
// picker. Powers "which companies do we search". Shows the curated catalog as
// checkboxes grouped by category, with a text filter, category chips, a
// selected-count summary, and a custom-add for anything not listed.
//
// Controlled: parent owns the selected Board[] (by provider+token) and gets
// onChange. Used both in Settings (durable set) and as a Jobs quick-pick.
import { useMemo, useState } from 'react';
import type { Board, BoardProvider, CatalogCompany } from '../api/types';
import { Icon } from './Icon';

const PROVIDER_HINT: Record<BoardProvider, string> = {
  greenhouse: 'boards.greenhouse.io/<token>',
  lever: 'jobs.lever.co/<token>',
  ashby: 'jobs.ashbyhq.com/<token>',
  amazon: 'proprietary API (one entry)',
};

const key = (b: { provider: string; token: string }) => `${b.provider}:${b.token}`;

export function CompanyCatalog({
  catalog, selected, onChange, compact = false,
}: {
  catalog: CatalogCompany[];
  selected: Board[];
  onChange: (next: Board[]) => void;
  compact?: boolean;   // Jobs quick-pick uses a tighter layout
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('All');
  const [showAdd, setShowAdd] = useState(false);
  const [np, setNp] = useState<BoardProvider>('greenhouse');
  const [nt, setNt] = useState('');
  const [nn, setNn] = useState('');

  const selKeys = useMemo(() => new Set(selected.map(key)), [selected]);
  const categories = useMemo(
    () => ['All', ...Array.from(new Set(catalog.map((c) => c.category)))],
    [catalog],
  );

  // Companies the user added that aren't in the catalog — show them too so they
  // can be toggled off. Keyed the same way.
  const catalogKeys = useMemo(() => new Set(catalog.map(key)), [catalog]);
  const customSelected = selected.filter((b) => !catalogKeys.has(key(b)));

  const rows: CatalogCompany[] = useMemo(() => {
    const fromCatalog = catalog.slice();
    const fromCustom: CatalogCompany[] = customSelected.map((b) => ({
      name: b.company, provider: b.provider, token: b.token, category: 'Custom',
    }));
    const all = [...fromCatalog, ...fromCustom];
    const ql = q.trim().toLowerCase();
    return all.filter((c) => {
      if (cat !== 'All' && c.category !== cat) return false;
      if (ql && !(`${c.name} ${c.provider} ${c.token}`.toLowerCase().includes(ql))) return false;
      return true;
    });
  }, [catalog, customSelected, q, cat]);

  const toggle = (c: CatalogCompany) => {
    const k = key(c);
    if (selKeys.has(k)) onChange(selected.filter((b) => key(b) !== k));
    else onChange([...selected, { provider: c.provider, token: c.token, company: c.name }]);
  };

  const addCustom = () => {
    const token = nt.trim();
    if (!token) return;
    const b: Board = { provider: np, token, company: nn.trim() || token };
    if (!selKeys.has(key(b))) onChange([...selected, b]);
    setNt(''); setNn(''); setShowAdd(false);
  };

  const selectAllVisible = () => {
    const add = rows.filter((c) => !selKeys.has(key(c))).map((c) => ({ provider: c.provider, token: c.token, company: c.name }));
    onChange([...selected, ...add]);
  };
  const clearAll = () => onChange([]);

  return (
    <div className={`catalog${compact ? ' catalog--compact' : ''}`}>
      <div className="catalog-controls">
        <div className="catalog-search">
          <Icon name="tailor" size={13} />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search companies…" aria-label="Search companies" />
        </div>
        <span className="catalog-count">{selected.length} selected</span>
      </div>

      <div className="chip-row catalog-cats">
        {categories.map((c) => (
          <button key={c} className={`chip${cat === c ? ' chip--on' : ''}`} onClick={() => setCat(c)}>{c}</button>
        ))}
      </div>

      <div className="catalog-list">
        {rows.map((c) => {
          const on = selKeys.has(key(c));
          return (
            <button key={key(c)} className={`catalog-row${on ? ' is-on' : ''}`} onClick={() => toggle(c)} role="checkbox" aria-checked={on}>
              <span className={`catalog-check${on ? ' on' : ''}`}>{on ? <Icon name="check" size={12} /> : null}</span>
              <span className="catalog-name">{c.name}</span>
              <span className="catalog-cat">{c.category}</span>
              <span className={`src-tag src-${c.provider}`}>{c.provider}</span>
            </button>
          );
        })}
        {!rows.length ? <div className="micro" style={{ padding: 'var(--u3)' }}>No matches. Add a custom company below.</div> : null}
      </div>

      <div className="catalog-foot">
        <div className="row" style={{ gap: 'var(--u2)' }}>
          <button className="btn btn--sm btn--ghost" onClick={selectAllVisible} disabled={!rows.length}>Select shown</button>
          <button className="btn btn--sm btn--ghost" onClick={clearAll} disabled={!selected.length}>Clear all</button>
        </div>
        {showAdd ? (
          <div className="catalog-add">
            <select className="input" value={np} onChange={(e) => setNp(e.target.value as BoardProvider)} aria-label="Provider">
              {(['greenhouse', 'lever', 'ashby'] as BoardProvider[]).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input className="input" value={nt} onChange={(e) => setNt(e.target.value)}
              placeholder={PROVIDER_HINT[np]} aria-label="Board token"
              onKeyDown={(e) => { if (e.key === 'Enter') addCustom(); }} />
            <input className="input" value={nn} onChange={(e) => setNn(e.target.value)}
              placeholder="Company name" aria-label="Company name"
              onKeyDown={(e) => { if (e.key === 'Enter') addCustom(); }} />
            <button className="btn btn--sm" onClick={addCustom} disabled={!nt.trim()}>Add</button>
          </div>
        ) : (
          <button className="linklike" onClick={() => setShowAdd(true)}>+ Add a company not listed…</button>
        )}
      </div>
    </div>
  );
}
