// RefineChat — a Claude-web-style conversational resume editor.
//
// Two panes: the chat (left) walks the user through the resume's open [[ASK]]
// gaps one at a time and takes any free-form request ("shorten my skills", "I
// don't have that number", "reword the summary"); the live resume (right)
// re-renders after every turn as the assistant edits resume.md in place.
//
// Honest by construction: the assistant never invents a fact — if the user
// lacks a value it rewrites the line to stand without it (see
// prompts/refine-resume.md). Edits are in-place with a session-level Undo.
import { useEffect, useRef, useState } from 'react';
import { refine } from '../api/client';
import { ResumeMarkdown, countAsks } from './ResumeMarkdown';
import { Icon } from './Icon';

interface Msg { role: 'user' | 'assistant'; text: string; }

export function RefineChat({
  version, claudeOk, onExit, onWorkspaceChanged,
}: {
  version: number;
  claudeOk: boolean;
  onExit: () => void;
  onWorkspaceChanged: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [resume, setResume] = useState('');
  const [asks, setAsks] = useState<number>(0);
  const [done, setDone] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Kick off the session on mount.
  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    refine.start(version)
      .then((r) => {
        if (cancelled) return;
        setSessionId(r.sessionId);
        setMsgs([{ role: 'assistant', text: r.reply }]);
        setResume(r.resume); setAsks(r.asks); setDone(r.done);
      })
      .catch((e) => !cancelled && setErr((e as Error).message))
      .finally(() => !cancelled && setBusy(false));
    return () => { cancelled = true; };
  }, [version]);

  // Autoscroll the chat as messages arrive.
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs, busy]);

  const send = async (text: string) => {
    if (!sessionId || !text.trim() || busy) return;
    setErr(null);
    setMsgs((m) => [...m, { role: 'user', text }]);
    setInput('');
    setBusy(true);
    try {
      const r = await refine.message(sessionId, text);
      setMsgs((m) => [...m, { role: 'assistant', text: r.reply }]);
      setResume(r.resume); setAsks(r.asks); setDone(r.done);
      onWorkspaceChanged();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const undo = async () => {
    if (!sessionId || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await refine.undo(sessionId);
      setResume(r.resume); setAsks(r.asks); setDone(false);
      setMsgs((m) => [...m, { role: 'assistant', text: 'Reverted every change from this session — your resume is back to where we started. Want to try again?' }]);
      onWorkspaceChanged();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  // Quick-reply chips shown under the composer for the current gap.
  const quickReplies = asks > 0 && !busy
    ? ["I don't have that value", 'Skip this one', 'Make it more concise']
    : [];

  return (
    <div className="refine">
      {/* ── chat pane ── */}
      <div className="refine-chat">
        <div className="refine-head">
          <div>
            <div className="refine-title"><Icon name="improve" size={15} /> Refine with chat</div>
            <div className="micro">
              {asks > 0 ? <>{asks} gap{asks > 1 ? 's' : ''} left · I ask, you answer (or say you don’t have it)</>
                : done ? 'Looks complete — ask for any other change'
                : 'Answer a gap, or tell me any change you want'}
            </div>
          </div>
          <div className="row" style={{ gap: 'var(--u2)' }}>
            <button className="btn btn--sm btn--ghost" onClick={undo} disabled={busy || !sessionId} title="Undo all changes from this session">Undo all</button>
            <button className="btn btn--sm" onClick={onExit}>Done</button>
          </div>
        </div>

        <div className="refine-msgs" ref={scrollRef}>
          {msgs.map((m, i) => (
            <div key={i} className={`chat-msg chat-msg--${m.role}`}>
              {m.role === 'assistant' ? <span className="chat-who">Editor</span> : null}
              <div className="chat-bubble">{m.text}</div>
            </div>
          ))}
          {busy ? <div className="chat-msg chat-msg--assistant"><span className="chat-who">Editor</span><div className="chat-bubble chat-typing"><span/><span/><span/></div></div> : null}
          {err ? <div className="errbox mt3"><div className="msg">{err}</div></div> : null}
        </div>

        <div className="refine-compose">
          {quickReplies.length ? (
            <div className="chip-row" style={{ marginBottom: 'var(--u2)' }}>
              {quickReplies.map((q) => (
                <button key={q} className="chip" disabled={busy} onClick={() => send(q)}>{q}</button>
              ))}
            </div>
          ) : null}
          <div className="refine-input-row">
            <textarea
              className="refine-input" value={input} disabled={busy || !claudeOk || !sessionId}
              placeholder={claudeOk ? 'Answer, or ask for any change — e.g. “tighten my summary”' : 'Claude CLI unavailable'}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); } }}
              rows={2}
            />
            <button className="btn btn--primary" disabled={busy || !input.trim()} onClick={() => send(input)}>
              <Icon name="arrow" size={14} />
            </button>
          </div>
          <div className="micro" style={{ marginTop: 4 }}>Enter to send · Shift+Enter for a new line. Changes save live; nothing is invented.</div>
        </div>
      </div>

      {/* ── live resume pane ── */}
      <div className="refine-preview">
        <div className="refine-preview-head">
          <span className="eyebrow" style={{ margin: 0 }}>Your resume · v{version}</span>
          {asks === 0 ? <span className="chip chip--good"><span className="chip-dot" />no gaps</span>
            : <span className="chip chip--warn"><span className="chip-dot" />{asks} gap{asks > 1 ? 's' : ''}</span>}
        </div>
        <div className="refine-doc resume-doc">
          {resume ? <ResumeMarkdown src={resume} /> : <p className="micro">Loading…</p>}
        </div>
      </div>
    </div>
  );
}

export { countAsks };
