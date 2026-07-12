// Export: pick version + template + optional JD → POST export → embed the PDF
// (GET /exports/:file.pdf) in a preview pane. Surface any [[ASK]] warnings.
import { useState } from 'react';
import { actions } from '../api/client';
import type { WorkspaceTree } from '../api/types';
import { useAction } from '../hooks/useAction';
import { hasAsk } from '../lib/score';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';

const TEMPLATES = ['ats-clean', 'compact', 'classic'];

export function ExportView({
  tree, selectedVersion, typstOk,
}: { tree: WorkspaceTree | null; selectedVersion: number | null; typstOk: boolean }) {
  const [version, setVersion] = useState<number | null>(selectedVersion);
  const [template, setTemplate] = useState(TEMPLATES[0]);
  const [slug, setSlug] = useState<string>('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const exp = useAction();

  const v = version ?? selectedVersion;

  const run = () => {
    if (v === null) return;
    setPdfUrl(null); setWarnings([]);
    exp.run((h) => actions.export({ resumeVersion: v, slug: slug || undefined, template }, h), {
      onDone: (d) => {
        const path = (d.result as { pdfPath?: string })?.pdfPath ?? (d as { pdfPath?: string }).pdfPath;
        if (path) {
          const file = path.split('/').pop();
          setPdfUrl(`/exports/${file}?t=${Date.now()}`); // cache-bust re-renders
        }
        const asks = (d.result as { asks?: string[] })?.asks;
        if (Array.isArray(asks)) setWarnings(asks.filter((a) => hasAsk(a) || true));
      },
    });
  };

  if (!tree?.resumes.length) {
    return <div className="content"><Empty title="Nothing to export yet">Upload and improve a resume first.</Empty></div>;
  }

  return (
    <div className="content content--wide">
      <p className="eyebrow">Export</p>
      <h1 className="h1">Render an ATS-safe PDF</h1>
      <p className="lede">Pick the version and a template. The PDF renders locally with Typst — document-faithful, parser-friendly.</p>

      <div className="card">
        <div className="row wrap" style={{ gap: 'var(--u6)' }}>
          <label className="stack-4" style={{ gap: 6 }}>
            <span className="eyebrow" style={{ margin: 0 }}>Version</span>
            <select className="input" value={v ?? ''} onChange={(e) => setVersion(Number(e.target.value))}>
              {tree.resumes.slice().sort((a, b) => a.version - b.version).map((r) => (
                <option key={r.version} value={r.version}>v{r.version} · {r.reason}</option>
              ))}
            </select>
          </label>
          <label className="stack-4" style={{ gap: 6 }}>
            <span className="eyebrow" style={{ margin: 0 }}>Template</span>
            <select className="input" value={template} onChange={(e) => setTemplate(e.target.value)}>
              {TEMPLATES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="stack-4" style={{ gap: 6 }}>
            <span className="eyebrow" style={{ margin: 0 }}>Aimed at (optional)</span>
            <select className="input" value={slug} onChange={(e) => setSlug(e.target.value)}>
              <option value="">— general —</option>
              {tree.jds.map((j) => <option key={j.slug} value={j.slug}>{j.company || j.slug}</option>)}
            </select>
          </label>
          <button className="btn btn--primary" style={{ alignSelf: 'flex-end' }} disabled={!typstOk || v === null || exp.state.status === 'running'} onClick={run}>
            <Icon name="export" size={14} /> Render PDF
          </button>
        </div>
      </div>

      {exp.state.status === 'running' ? <Progress message={exp.state.message} /> : null}
      {exp.state.status === 'error' && exp.state.error ? <FallbackError error={exp.state.error} /> : null}

      {warnings.length ? (
        <div className="banner mt6" role="status">
          <Icon name="alert" size={15} style={{ color: 'var(--warn)' }} />
          <span><b>{warnings.length} unresolved [[ASK]] placeholder{warnings.length > 1 ? 's' : ''}</b> made it into this PDF. Fill them in before you send it.</span>
        </div>
      ) : null}

      {pdfUrl ? (
        <div className="mt6">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 'var(--u3)' }}>
            <span className="eyebrow" style={{ margin: 0 }}>Preview</span>
            <a className="btn btn--sm" href={pdfUrl} target="_blank" rel="noreferrer noopener"><Icon name="export" size={13} /> Open full size</a>
          </div>
          <div className="pdf-pane"><iframe src={pdfUrl} title="Rendered resume PDF" /></div>
        </div>
      ) : exp.state.status !== 'running' ? (
        <Empty title="No preview yet">Render a PDF to see it here.</Empty>
      ) : null}
    </div>
  );
}
