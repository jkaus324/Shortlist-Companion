// Error state that shows the terminal `fallback` command verbatim (API.md philosophy:
// degrade to "run this in your terminal", never to "broken").
import { useState } from 'react';
import { Icon } from './Icon';
import type { SseError } from '../api/types';

export function FallbackError({ error }: { error: SseError }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!error.fallback) return;
    try { await navigator.clipboard.writeText(error.fallback); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { /* clipboard blocked; command is visible anyway */ }
  };
  return (
    <div className="errbox" role="alert">
      <div className="msg row"><Icon name="alert" /> <span>{error.message || 'That action failed.'}</span></div>
      {error.fallback ? (
        <>
          <div className="hint">You can run the same step in your terminal:</div>
          <div className="fallback-cmd">
            <span><span className="muted">$ </span>{error.fallback}</span>
            <button className="btn btn--sm btn--ghost" onClick={copy} aria-label="Copy command">
              <Icon name="copy" size={13} /> {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </>
      ) : (
        <div className="hint">Check that the local server (port 8787) is running.</div>
      )}
    </div>
  );
}
