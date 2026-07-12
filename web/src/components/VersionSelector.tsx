// Version DAG selector from /api/workspace/tree. Draws parent→child edges.
import type { ResumeNode } from '../api/types';

export function VersionSelector({
  resumes, selected, onSelect,
}: { resumes: ResumeNode[]; selected: number | null; onSelect: (v: number) => void }) {
  if (!resumes.length) return <span className="muted" style={{ fontSize: 13 }}>no versions yet</span>;
  // order by version so edges read left→right along the DAG spine
  const ordered = [...resumes].sort((a, b) => a.version - b.version);
  return (
    <div className="dag" role="group" aria-label="Resume version">
      {ordered.map((r, i) => (
        <span key={r.version} className="row" style={{ gap: 6 }}>
          {i > 0 ? <span className="dag-edge" aria-hidden="true">→</span> : null}
          <button
            className="dag-node"
            aria-current={selected === r.version}
            title={`v${r.version} · ${r.reason}${r.parent !== null ? ` (from v${r.parent})` : ''}`}
            onClick={() => onSelect(r.version)}
          >
            v{r.version}
          </button>
        </span>
      ))}
    </div>
  );
}
