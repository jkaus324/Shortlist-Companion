// MarketPanel — "what this role actually wants," mined from real job postings.
//
// Shown under the role picker on the Score tab. If a market profile exists for
// the selected role, it renders the real requirement frequencies + seniority.
// If not, it offers a one-click "Analyze real postings" button that runs the
// mine-jds action (fetches ~20 live JDs and has claude extract requirements).
//
// This is the honest, evidence-backed answer to "what should my resume show for
// this role" — every % is countable from real postings, not our guesses.
import { useCallback, useEffect, useState } from 'react';
import { getMarketProfile, getMarketProfiles, actions } from '../api/client';
import type { MarketProfile, ReqTier } from '../api/types';
import { useAction } from '../hooks/useAction';
import { Icon } from './Icon';
import { Progress } from './Progress';
import { FallbackError } from './FallbackError';

const tierTone: Record<ReqTier, 'good' | 'warn' | 'bad'> = {
  'table-stakes': 'good', common: 'warn', differentiator: 'bad',
};
const tierLabel: Record<ReqTier, string> = {
  'table-stakes': 'table stakes', common: 'common', differentiator: 'edge',
};

export function MarketPanel({
  roleId, roleLabel, keywords, claudeOk,
}: {
  roleId: string;
  roleLabel: string;
  keywords: string[];
  claudeOk: boolean;
}) {
  const [profile, setProfile] = useState<MarketProfile | null>(null);
  const [loaded, setLoaded] = useState(false);
  const mine = useAction();

  const load = useCallback(async (id: string) => {
    setLoaded(false);
    try {
      // Check the list (always 200) before requesting the detail, so a role with
      // no mined profile yet doesn't spam the console with an expected 404.
      const { profiles } = await getMarketProfiles();
      if (profiles.some((p) => p.roleId === id)) setProfile(await getMarketProfile(id));
      else setProfile(null);
    } catch { setProfile(null); }
    finally { setLoaded(true); }
  }, []);

  useEffect(() => { void load(roleId); }, [roleId, load]);

  const doMine = () => {
    mine.run((h) => actions.mineJds({
      roleId, roleLabel, keywords: keywords.length ? keywords : [roleLabel.toLowerCase()], limit: 40,
    }, h), { onDone: () => { void load(roleId); } });
  };

  const [open, setOpen] = useState(false);

  if (!loaded && !mine.state.status) return null;

  const hasProfile = !!(profile && profile.requirements.length);
  const n = profile?.mined?.postings_analyzed ?? 0;
  // One-line teaser for the collapsed header — the top few demands.
  const teaser = hasProfile
    ? profile!.requirements.slice(0, 3).map((r) => `${r.name.split(/[/(]/)[0].trim()} ${r.pct}%`).join(' · ')
    : '';

  return (
    <div className="market-panel">
      {mine.state.status === 'running' ? (
        <Progress message={mine.state.message} tokens={mine.state.tokens} />
      ) : null}
      {mine.state.status === 'error' && mine.state.error ? <FallbackError error={mine.state.error} /> : null}

      {hasProfile && mine.state.status !== 'running' ? (
        <div className={`market-collapse${open ? ' is-open' : ''}`}>
          <button className="market-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <Icon name="arrow" size={13} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' }} />
            <span className="market-toggle-title">What this role wants</span>
            <span className="market-toggle-sub">{open ? `${n} real postings` : `${n} real postings · ${teaser}`}</span>
          </button>
          {open ? (
            <MarketReport profile={profile!} onRefresh={doMine} refreshing={false} claudeOk={claudeOk} />
          ) : null}
        </div>
      ) : mine.state.status !== 'running' ? (
        <div className="market-empty">
          <div className="micro">
            <Icon name="tailor" size={13} /> See what <strong>{roleLabel}</strong> roles actually demand — analyze real, live postings from your job boards.
          </div>
          <button className="btn btn--sm" disabled={!claudeOk} onClick={doMine}>Analyze real postings</button>
        </div>
      ) : null}
    </div>
  );
}

function MarketReport({
  profile, onRefresh, refreshing, claudeOk,
}: {
  profile: MarketProfile; onRefresh: () => void; refreshing: boolean; claudeOk: boolean;
}) {
  const top = profile.requirements.slice(0, 12);
  const max = Math.max(1, ...top.map((r) => r.pct ?? 0));
  return (
    <div className="market-report">
      <div className="row" style={{ justifyContent: 'flex-end', alignItems: 'baseline' }}>
        <button className="btn btn--sm btn--ghost" disabled={!claudeOk || refreshing} onClick={onRefresh} title="Re-analyze fresh postings">
          {refreshing ? '…' : 'Refresh'}
        </button>
      </div>
      {profile.seniority?.typical_years ? (
        <div className="micro market-seniority">Typical seniority: <strong>{profile.seniority.typical_years} yrs</strong></div>
      ) : null}

      <div className="market-reqs">
        {top.map((r) => (
          <div className="market-req" key={r.name} title={r.example || undefined}>
            <div className="market-req-head">
              <span className="market-req-name">{r.name}</span>
              <span className={`chip chip--${tierTone[r.tier]}`}><span className="chip-dot" />{tierLabel[r.tier]}</span>
            </div>
            <div className="market-bar">
              <span style={{ width: `${Math.round(((r.pct ?? 0) / max) * 100)}%` }} className={`tone-bg-${tierTone[r.tier]}`} />
              <span className="market-pct">{r.pct}%</span>
            </div>
          </div>
        ))}
      </div>
      <div className="micro market-note">
        {profile.mined?.note || 'A market snapshot from public boards — refresh anytime.'}
      </div>
    </div>
  );
}
