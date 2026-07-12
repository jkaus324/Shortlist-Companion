// ResumeView — read, edit, and download the selected resume version.
//
// Fills the gap between "a version exists" and "I can see/get it": renders the
// resume markdown cleanly (with [[ASK]] placeholders highlighted), lets the user
// edit the text in place and Save (writes resume.md — a direct edit, no AI, no
// new version), and download an ATS-safe PDF (renders via the export action,
// then triggers a real Save-As).
import { useCallback, useEffect, useRef, useState } from 'react';
import { getResume, saveResume, actions } from '../api/client';
import type { WorkspaceTree } from '../api/types';
import { useAction } from '../hooks/useAction';
import { Icon } from '../components/Icon';
import { Progress } from '../components/Progress';
import { FallbackError } from '../components/FallbackError';
import { Empty } from '../components/Empty';
import { SkeletonBlock } from '../components/Skeleton';
import { ResumeMarkdown, countAsks } from '../components/ResumeMarkdown';
import { RefineChat } from '../components/RefineChat';

export function ResumeView({
  tree, version, claudeOk, typstOk, onWorkspaceChanged,
}: {
  tree: WorkspaceTree | null;
  version: number | null;
  claudeOk: boolean;
  typstOk: boolean;
  onWorkspaceChanged: () => void;
}) {
  const [raw, setRaw] = useState<string>('');
  const [draft, setDraft] = useState<string>('');
  const [editing, setEditing] = useState(false);
  const [chatting, setChatting] = useState(false); // refine-with-chat mode
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fitOnePage, setFitOnePage] = useState(true); // compact template by default
  const exp = useAction();

  const load = useCallback(async (v: number) => {
    setLoading(true); setLoadErr(null); setEditing(false);
    try { const r = await getResume(v); setRaw(r.raw); setDraft(r.raw); }
    catch (e) { setRaw(''); setLoadErr((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  // Load whenever the selected version changes.
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (version !== null && version !== shown.current) { shown.current = version; void load(version); }
  }, [version, load]);

  const askCount = countAsks(editing ? draft : raw);

  const save = async () => {
    if (version === null) return;
    setSaving(true);
    try {
      await saveResume(version, draft);
      setRaw(draft); setEditing(false); onWorkspaceChanged();
    } catch (e) { setLoadErr((e as Error).message); }
    finally { setSaving(false); }
  };

  const downloadMd = () => {
    const blob = new Blob([raw], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `resume-v${version}.md`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadPdf = () => {
    if (version === null) return;
    // "Fit to one page" → the denser compact template (same ATS-safety, tighter
    // spacing); off → the roomier clean template.
    const template = fitOnePage ? 'ats-compact' : 'ats-clean';
    exp.run((h) => actions.export({ resumeVersion: version, template }, h), {
      onDone: (d) => {
        const served = (d.result as { pdfPath?: string })?.pdfPath;
        if (served) {
          const file = served.split('/').pop();
          triggerDownload(`/exports/${file}?download=1`, file || `resume-v${version}.pdf`);
        }
      },
    });
  };

  if (!tree?.resumes.length) {
    return <div className="content"><Empty title="No resume yet">Upload one on the Score tab first.</Empty></div>;
  }

  // ── Refine-with-chat mode: full two-pane conversational editor ──
  if (chatting && version !== null) {
    return (
      <div className="content content--full">
        <RefineChat
          version={version}
          claudeOk={claudeOk}
          onWorkspaceChanged={onWorkspaceChanged}
          onExit={() => { setChatting(false); void load(version); }}
        />
      </div>
    );
  }

  return (
    <div className="content content--wide">
      <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div>
          <p className="eyebrow">Resume · v{version ?? 0}</p>
          <h1 className="h1">{editing ? 'Editing your resume' : 'Your resume'}</h1>
        </div>
        <div className="row" style={{ gap: 'var(--u3)' }}>
          {editing ? (
            <>
              <button className="btn btn--ghost" disabled={saving} onClick={() => { setDraft(raw); setEditing(false); }}>Cancel</button>
              <button className="btn btn--primary" disabled={saving || !draft.trim()} onClick={save}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn--sm btn--primary" onClick={() => setChatting(true)} disabled={loading || !raw || !claudeOk}
                title={claudeOk ? 'Fill gaps and make changes by chatting' : 'Claude CLI unavailable'}>
                <Icon name="improve" size={13} /> Refine with chat
              </button>
              <button className="btn btn--sm" onClick={() => setEditing(true)} disabled={loading || !raw}>
                <Icon name="improve" size={13} /> Edit text
              </button>
              <button className="btn btn--sm" onClick={downloadMd} disabled={loading || !raw}>
                <Icon name="export" size={13} /> Markdown
              </button>
              <label className="fit-toggle" title="Use the denser one-page template (same ATS-safety)">
                <input type="checkbox" checked={fitOnePage} onChange={(e) => setFitOnePage(e.target.checked)} />
                <span>Fit to one page</span>
              </label>
              <button className="btn btn--sm" onClick={downloadPdf}
                disabled={loading || !raw || !typstOk || exp.state.status === 'running'}
                title={typstOk ? 'Render + download an ATS-safe PDF' : 'Typst not installed — see the Export tab'}>
                <Icon name="export" size={13} /> {exp.state.status === 'running' ? 'Rendering…' : 'Download PDF'}
              </button>
            </>
          )}
        </div>
      </div>

      {askCount > 0 && !editing ? (
        <div className="banner mt4" role="status">
          <Icon name="alert" size={15} style={{ color: 'var(--warn)' }} />
          <span><b>{askCount} gap{askCount > 1 ? 's' : ''} to fill</b> — real facts only you can supply, highlighted below.
            {' '}Easiest way:{' '}
            <button className="linklike" onClick={() => setChatting(true)} disabled={!claudeOk}>refine with chat</button>
            {' '}— I’ll ask you one at a time.</span>
        </div>
      ) : askCount > 0 && editing ? (
        <div className="banner mt4" role="status">
          <Icon name="alert" size={15} style={{ color: 'var(--warn)' }} />
          <span><b>{askCount} [[ASK]] placeholder{askCount > 1 ? 's' : ''}</b> — replace them inline with real facts.</span>
        </div>
      ) : null}

      {exp.state.status === 'running' ? <Progress message={exp.state.message} /> : null}
      {exp.state.status === 'error' && exp.state.error ? <FallbackError error={exp.state.error} /> : null}
      {loadErr ? <FallbackError error={{ message: loadErr, fallback: '' }} /> : null}

      {loading ? <div className="mt6"><SkeletonBlock /></div> : editing ? (
        <textarea className="resume-editor mt4" value={draft} onChange={(e) => setDraft(e.target.value)}
          spellCheck aria-label="Resume markdown" />
      ) : raw ? (
        <div className="resume-doc mt4"><ResumeMarkdown src={raw} /></div>
      ) : null}
    </div>
  );
}

function triggerDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}
