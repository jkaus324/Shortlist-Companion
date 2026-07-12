// Focused overlay that previews the ShareCard and exports it as a crisp PNG.
// Capture strategy: the modal shows a CSS-scaled preview, but the node handed to
// html-to-image is a SEPARATE off-screen host rendered at the exact 1200×675 with
// pixelRatio 2 → a 2400×1350 retina PNG. Fonts are awaited (document.fonts.ready)
// before capture so the self-hosted woff2 faces are embedded, not swapped.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import type { DiffEntry } from '../api/types';
import { ShareCard, CARD_W, CARD_H } from './ShareCard';
import { Icon } from './Icon';

export function ShareCardModal({
  entries, onClose,
}: {
  entries: DiffEntry[];
  onClose: () => void;
}) {
  const captureRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fit the exact-size card into the viewport for the on-screen preview only.
  useEffect(() => {
    const fit = () => {
      const pad = 220; // room for toolbar + gutters
      const s = Math.min(
        (window.innerWidth - 96) / CARD_W,
        (window.innerHeight - pad) / CARD_H,
        1,
      );
      setScale(Math.max(0.2, s));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // Esc to close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const download = useCallback(async () => {
    const node = captureRef.current;
    if (!node) return;
    setBusy(true);
    setError(null);
    try {
      // Ensure the custom faces are fully loaded before rasterizing, else the
      // canvas paints the fallback serif/sans and the PNG looks off-brand.
      if (document.fonts?.ready) await document.fonts.ready;
      const dataUrl = await toPng(node, {
        width: CARD_W,
        height: CARD_H,
        pixelRatio: 2, // retina-crisp 2400×1350
        cacheBust: true,
        backgroundColor: '#0d0f12', // canvas token — no transparent edges
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'shortlist-card.png';
      a.click();
    } catch {
      setError('Could not render the PNG. Try again.');
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <div className="sc-overlay" role="dialog" aria-modal="true" aria-label="Share card"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {/* Scaled preview (transform only affects display, not the exported node). */}
      <div ref={stageRef} className="sc-stage"
        style={{ width: CARD_W * scale, height: CARD_H * scale }}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: CARD_W, height: CARD_H }}>
          <ShareCard entries={entries} />
        </div>
      </div>

      <div className="sc-toolbar">
        <button className="btn btn--primary" onClick={download} disabled={busy}>
          <Icon name="export" size={14} /> {busy ? 'Rendering…' : 'Download PNG'}
        </button>
        <button className="btn btn--ghost" onClick={onClose}>Close</button>
        <span className="sc-hint">{error ?? '1200 × 675 · exports at 2×'}</span>
      </div>

      {/* Off-screen full-size capture host — the actual node html-to-image reads. */}
      <div className="sc-capture-host" aria-hidden="true">
        <ShareCard ref={captureRef} entries={entries} />
      </div>
    </div>
  );
}
