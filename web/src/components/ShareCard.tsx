// SHARE CARD — the screenshot-perfect artifact that travels on LinkedIn.
// A fixed 1200×675 (16:9) frame showing the 1–2 STRONGEST before→after
// transformations. NEVER renders an [[ASK]] gap — unfilled facts are not final
// text and must never be shared as if they were. Tokens-only (DESIGN.md).
import { forwardRef } from 'react';
import type { DiffEntry } from '../api/types';
import { hasAsk } from '../lib/score';

// Fixed social dimensions — exact, so the 2x export is pixel-crisp.
export const CARD_W = 1200;
export const CARD_H = 675;

// A change is shareable only if neither side carries an [[ASK]] gap and both
// sides have real copy.
export function isShareable(e: DiffEntry): boolean {
  if (e.hasAsk) return false;
  if (hasAsk(e.after) || hasAsk(e.before)) return false;
  return Boolean(e.after && e.after.trim() && e.before && e.before.trim());
}

// Deterministic "strength" heuristic: reward quantified afters (digits, %, $, x)
// and a healthy before→after length delta. Higher = stronger. Ties fall back to
// original order via a stable sort on the index.
function strength(e: DiffEntry): number {
  const after = e.after ?? '';
  const numbers = (after.match(/\d/g) ?? []).length;
  const metrics = (after.match(/[%$]|(?:\b\d+(?:\.\d+)?x\b)/gi) ?? []).length;
  const delta = Math.max(0, after.length - (e.before?.length ?? 0));
  return numbers * 3 + metrics * 6 + Math.min(delta, 120) / 12;
}

// Pick the 1–2 strongest shareable transformations, deterministically.
export function pickHighlights(entries: DiffEntry[]): DiffEntry[] {
  const shareable = entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => isShareable(e));
  shareable.sort((a, b) => {
    const d = strength(b.e) - strength(a.e);
    return d !== 0 ? d : a.i - b.i; // stable: original order on ties
  });
  return shareable.slice(0, 2).map(({ e }) => e);
}

export const ShareCard = forwardRef<HTMLDivElement, { entries: DiffEntry[] }>(
  function ShareCard({ entries }, ref) {
    const highlights = pickHighlights(entries);
    const single = highlights.length === 1;

    return (
      <div ref={ref} className="sharecard" role="img"
        aria-label="Shortlist Companion — resume rewrite before and after">
        <div className="sharecard-inner">
          <header className="sc-head">
            <span className="sc-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="34" height="34">
                <rect width="32" height="32" rx="7" fill="#0d0f12" />
                <rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="none" stroke="#2a3038" />
                <path d="M9 20.5 L15 13.5 L19 17 L23.5 10.5" fill="none"
                  stroke="#ff6b2c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="23.5" cy="10.5" r="2" fill="#ff6b2c" />
              </svg>
            </span>
            <div className="sc-wordmark">
              Shortlist <span className="ember">Companion</span>
            </div>
            <div className="sc-tagline">Rewritten to get shortlisted.</div>
          </header>

          <div className={`sc-body${single ? ' sc-body--single' : ''}`}>
            {highlights.map((e, i) => (
              <article className="sc-change" key={i}>
                {e.title ? <div className="sc-change-title">{e.title}</div> : null}
                <div className="sc-line">
                  <span className="sc-tag">Before</span>
                  <p className="sc-before">{e.before}</p>
                </div>
                <div className="sc-line">
                  <span className="sc-tag sc-tag--after">After</span>
                  <p className="sc-after">{e.after}</p>
                </div>
              </article>
            ))}
          </div>

          <footer className="sc-foot">
            <span>shortlist-companion</span>
            <span className="sc-foot-dot" aria-hidden="true">·</span>
            <span className="sc-foot-muted">runs on your own Claude</span>
          </footer>
        </div>
      </div>
    );
  },
);
