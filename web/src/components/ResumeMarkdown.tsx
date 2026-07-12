// ResumeMarkdown — tiny dependency-free renderer for resume.md.
//
// Handles: # / ## / ### headings, **bold**, - bullets, --- rules, blank lines,
// and highlights [[ASK: …]] placeholders as inline chips. Deliberately minimal —
// resume.md is simple, structured markdown, not arbitrary HTML. Shared by the
// Resume view and the refine chat's live preview.
import type { ReactNode } from 'react';
import { splitAsk } from '../lib/score';

export function ResumeMarkdown({ src }: { src: string }) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let bullets: string[] = [];

  const flush = () => {
    if (!bullets.length) return;
    out.push(
      <ul className="resume-ul" key={`ul-${out.length}`}>
        {bullets.map((b, i) => <li key={i}>{renderInline(b)}</li>)}
      </ul>,
    );
    bullets = [];
  };

  for (const line of lines) {
    const t = line.trim();
    if (/^-\s+/.test(t)) { bullets.push(t.replace(/^-\s+/, '')); continue; }
    flush();
    if (!t) continue;
    if (/^#\s+/.test(t)) out.push(<h2 className="resume-name" key={out.length}>{renderInline(t.replace(/^#\s+/, ''))}</h2>);
    else if (/^##\s+/.test(t)) out.push(<h3 className="resume-section" key={out.length}>{renderInline(t.replace(/^##\s+/, ''))}</h3>);
    else if (/^###\s+/.test(t)) out.push(<h4 className="resume-sub" key={out.length}>{renderInline(t.replace(/^###\s+/, ''))}</h4>);
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) out.push(<hr className="resume-hr" key={out.length} />);
    else out.push(<p className="resume-p" key={out.length}>{renderInline(t)}</p>);
  }
  flush();
  return <>{out}</>;
}

// Inline: **bold** + [[ASK: …]] chips.
function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  splitAsk(text).forEach((seg, i) => {
    if (seg.type === 'ask') {
      nodes.push(<span className="ask-chip" key={`a${i}`} title="A real fact only you can supply">{seg.value || 'needs a fact'}</span>);
    } else {
      seg.value.split(/(\*\*[^*]+\*\*)/).forEach((part, j) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) nodes.push(<strong key={`b${i}-${j}`}>{part.slice(2, -2)}</strong>);
        else if (part) nodes.push(<span key={`t${i}-${j}`}>{part}</span>);
      });
    }
  });
  return nodes;
}

export function countAsks(src: string): number {
  const m = (src || '').match(/\[\[ASK:/gi);
  return m ? m.length : 0;
}
