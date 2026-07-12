// THE HERO. After rewrite, GET /api/workspace/diff/:version → each change as
// Before (muted, struck) → After (primary) → Why (accent-dim) → Source (muted).
// [[ASK]] renders as an inline ember "needs your input" chip, never final text.
// Screenshot-beautiful; subtle staggered reveal (reduced-motion aware).
import { useCallback, useRef, useState } from 'react';
import { getDiff, actions } from '../api/client';
import type { DiffEntry } from '../api/types';
import { useAction } from '../hooks/useAction';
import { hasAsk } from '../lib/score';
import { AskText } from '../components/AskText';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';
import { SkeletonBlock } from '../components/Skeleton';
import { ReportFooter } from '../components/ReportFooter';
import { ShareCardModal } from '../components/ShareCardModal';
import { pickHighlights } from '../components/ShareCard';

export function WhyDiffView({
  baseVersion, latestVersion, claudeOk, onWorkspaceChanged, onSelectVersion,
}: {
  baseVersion: number | null;
  latestVersion: number | null;
  claudeOk: boolean;
  onWorkspaceChanged: () => void;
  onSelectVersion: (v: number) => void;
}) {
  const [entries, setEntries] = useState<DiffEntry[] | null>(null);
  const [summary, setSummary] = useState<string | undefined>();
  const [shownFor, setShownFor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const rewrite = useAction();
  const captureRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (v: number) => {
    setLoading(true);
    try { const d = await getDiff(v); setEntries(d.entries); setSummary(d.summary); setShownFor(v); }
    catch { setEntries(null); }
    finally { setLoading(false); }
  }, []);

  // auto-load the diff for the latest (changed) version
  const auto = useRef<number | null>(null);
  if (latestVersion !== null && latestVersion !== auto.current) {
    auto.current = latestVersion;
    void load(latestVersion);
  }

  const runRewrite = () => {
    if (baseVersion === null) return;
    rewrite.run((h) => actions.rewrite(baseVersion, h), {
      onDone: (d) => {
        onWorkspaceChanged();
        const nv = (d.result as { newVersion?: number })?.newVersion ?? (d as { newVersion?: number }).newVersion;
        if (typeof nv === 'number') { onSelectVersion(nv); void load(nv); }
        else if (latestVersion !== null) void load(latestVersion);
      },
    });
  };

  const copyShare = async () => {
    if (!entries) return;
    const text = [
      `Resume rewrite — v${shownFor} · Shortlist Companion`,
      summary ? `\n${summary}\n` : '',
      ...entries.map((e) => `\n• ${e.title ?? 'Change'}\n  Before: ${e.before}\n  After:  ${e.after}\n  Why:    ${e.why}`),
    ].join('\n');
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); }
    catch { /* clipboard blocked */ }
  };

  if (rewrite.state.status === 'running') {
    return <div className="content"><h1 className="h1">Rewriting…</h1><Progress message={rewrite.state.message} tokens={rewrite.state.tokens} /></div>;
  }

  if (!entries && !loading) {
    return (
      <div className="content">
        <p className="eyebrow">Improve · step 2</p>
        <h1 className="h1">The why-diff</h1>
        <p className="lede">
          Every change, and the reason behind it. Nothing silent, nothing invented — where a fact
          is missing you&rsquo;ll see a marker, not a guess. This is the artifact worth sharing.
        </p>
        <button className="btn btn--primary" disabled={!claudeOk || baseVersion === null} onClick={runRewrite}>
          <Icon name="improve" size={14} /> Rewrite from v{baseVersion ?? 0}
        </button>
        {rewrite.state.status === 'error' && rewrite.state.error ? <FallbackError error={rewrite.state.error} /> : null}
      </div>
    );
  }

  if (loading) return <div className="content"><SkeletonBlock /></div>;
  if (entries && !entries.length) return <div className="content"><Empty title="No changes recorded">This version has no changes.md.</Empty></div>;

  const asks = entries!.filter((e) => e.hasAsk || hasAsk(e.after)).length;
  const highlights = pickHighlights(entries!);
  const canShare = highlights.length >= 1;

  return (
    <div className="content">
      <div className="diff-head">
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>Why-diff · v{shownFor}</p>
          <h1 className="h1" style={{ margin: '6px 0 0' }}>What changed, and why</h1>
        </div>
        <button className="btn btn--primary" disabled={!claudeOk || baseVersion === null} onClick={runRewrite}>
          <Icon name="improve" size={14} /> Rewrite again
        </button>
      </div>

      {summary ? <p className="diff-summary">{summary}</p> : null}

      <div className="share-frame">
        <span>
          A clean before → after → why record{asks > 0 ? <> · <span className="mono" style={{ color: 'var(--accent)' }}>{asks} still need your input</span></> : ' · ready to share'}
        </span>
        <div className="row" style={{ gap: 'var(--u2)' }}>
          <button className="btn btn--sm" onClick={copyShare}><Icon name="copy" size={13} /> {copied ? 'Copied' : 'Copy summary'}</button>
          <button
            className="btn btn--sm btn--primary"
            onClick={() => setShareOpen(true)}
            disabled={!canShare}
            title={canShare ? 'Open a screenshot-ready share card' : 'Fill in the [[ASK]] gaps first — a card only shares finished lines.'}
          >
            <Icon name="improve" size={13} /> Create share card
          </button>
        </div>
      </div>

      <div className="diff-list" ref={captureRef}>
        {entries!.map((e, i) => {
          const ask = e.hasAsk || hasAsk(e.after);
          return (
            <article className="diff-entry" key={i} style={{ animationDelay: `${Math.min(i * 60, 480)}ms` }}>
              {e.title ? <div className="diff-title">{e.title}</div> : null}
              <div className="label">Before</div>
              <div className="diff-before">{e.before}</div>
              <div className="label">After</div>
              <div className="diff-after">{ask ? <AskText text={e.after} /> : e.after}</div>
              <div className="diff-meta">
                {e.why ? <div className="diff-why"><b>Why.</b> {e.why}</div> : null}
                {e.source ? <div className="diff-source">source: {e.source}</div> : null}
              </div>
            </article>
          );
        })}
      </div>

      <ReportFooter />

      {shareOpen ? <ShareCardModal entries={entries!} onClose={() => setShareOpen(false)} /> : null}
    </div>
  );
}
