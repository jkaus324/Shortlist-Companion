// ProfileSwitcher — the person picker pinned atop the sidebar.
//
// Each profile is a fully isolated person (own resumes, profile.md, jobs). The
// active one scopes the whole app. Switching re-fetches everything (the parent
// passes onSwitched to reload the workspace tree + reset selected version).
import { useEffect, useRef, useState } from 'react';
import { getProfiles, createProfileApi, switchProfile, renameProfileApi, deleteProfileApi } from '../api/client';
import type { ProfileInfo, ProfilesState } from '../api/types';
import { Icon } from './Icon';

export function ProfileSwitcher({ onSwitched }: { onSwitched: () => void }) {
  const [state, setState] = useState<ProfilesState | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = () => getProfiles().then(setState).catch(() => setState(null));
  useEffect(() => { void refresh(); }, []);

  // Close the menu on outside click.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (!state) return null;
  const active = state.profiles.find((p) => p.id === state.active) ?? state.profiles[0];

  const doSwitch = async (id: string) => {
    if (id === state.active) { setOpen(false); return; }
    setBusy(true);
    try { setState(await switchProfile(id)); setOpen(false); onSwitched(); }
    finally { setBusy(false); }
  };
  const doCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const s = await createProfileApi(name); // server switches to it
      setState(s); setNewName(''); setAdding(false); setOpen(false); onSwitched();
    } finally { setBusy(false); }
  };
  const doRename = async (id: string) => {
    const name = renameVal.trim();
    if (!name) { setRenaming(null); return; }
    setBusy(true);
    try { setState(await renameProfileApi(id, name)); setRenaming(null); }
    finally { setBusy(false); }
  };
  const doDelete = async (p: ProfileInfo) => {
    if (state.profiles.length <= 1) return;
    if (!window.confirm(`Delete "${p.name}" and all its resumes, scores, and jobs? This cannot be undone.`)) return;
    setBusy(true);
    try { const s = await deleteProfileApi(p.id); setState(s); if (p.id === state.active) onSwitched(); }
    finally { setBusy(false); }
  };

  return (
    <div className="pswitch" ref={rootRef}>
      <button className="pswitch-current" onClick={() => setOpen((v) => !v)} aria-expanded={open} disabled={busy}>
        <span className="pswitch-avatar">{initials(active?.name)}</span>
        <span className="pswitch-name">{active?.name ?? 'Profile'}</span>
        <Icon name="arrow" size={13} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease', marginLeft: 'auto' }} />
      </button>

      {open ? (
        <div className="pswitch-menu">
          <div className="pswitch-list">
            {state.profiles.map((p) => (
              <div key={p.id} className={`pswitch-item${p.id === state.active ? ' is-active' : ''}`}>
                {renaming === p.id ? (
                  <input className="input pswitch-rename" value={renameVal} autoFocus
                    onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') doRename(p.id); if (e.key === 'Escape') setRenaming(null); }}
                    onBlur={() => doRename(p.id)} />
                ) : (
                  <button className="pswitch-pick" onClick={() => doSwitch(p.id)} disabled={busy}>
                    <span className="pswitch-avatar sm">{initials(p.name)}</span>
                    <span className="pswitch-meta">
                      <span className="pswitch-item-name">{p.name}</span>
                      <span className="pswitch-item-sub">
                        {p.stats ? `${p.stats.resumes} resume${p.stats.resumes === 1 ? '' : 's'}${p.stats.scored ? ' · scored' : ''}` : ''}
                      </span>
                    </span>
                    {p.id === state.active ? <Icon name="check" size={13} /> : null}
                  </button>
                )}
                <div className="pswitch-actions">
                  <button className="icon-btn sm" title="Rename" onClick={() => { setRenaming(p.id); setRenameVal(p.name); }}>✎</button>
                  {state.profiles.length > 1 ? (
                    <button className="icon-btn sm" title="Delete" onClick={() => doDelete(p)}>×</button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {adding ? (
            <div className="pswitch-add">
              <input className="input" placeholder="Name (e.g. Priya S.)" value={newName} autoFocus
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') doCreate(); if (e.key === 'Escape') { setAdding(false); setNewName(''); } }} />
              <button className="btn btn--sm btn--primary" disabled={busy || !newName.trim()} onClick={doCreate}>Add</button>
            </div>
          ) : (
            <button className="pswitch-new" onClick={() => setAdding(true)}>
              <Icon name="sparkNoop" size={13} /> Add person
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function initials(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
