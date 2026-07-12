// Deep-dive: one question at a time, large & centered. Progress rail
// (done=good, active=ember). On done, prompt to run Rewrite.
import { useState } from 'react';
import { deepDive } from '../api/client';
import { Icon } from '../components/Icon';
import { Empty } from '../components/Empty';

interface Turn { question: string; answered: boolean; }

export function DeepDiveView({
  version, claudeOk, onGoRewrite,
}: { version: number | null; claudeOk: boolean; onGoRewrite: () => void }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const start = async () => {
    if (version === null) return;
    setBusy(true); setErr(null);
    try {
      const r = await deepDive.start(version);
      setSessionId(r.sessionId);
      setCurrent(r.firstQuestion);
      setTurns([{ question: r.firstQuestion, answered: false }]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (!sessionId || !answer.trim()) return;
    setBusy(true); setErr(null);
    const myAnswer = answer;
    try {
      const r = await deepDive.answer(sessionId, myAnswer);
      setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? { ...t, answered: true } : t)));
      setAnswer('');
      if (r.done) { setCurrent(null); setDone(true); }
      else if (r.nextQuestion) {
        setCurrent(r.nextQuestion);
        setTurns((ts) => [...ts, { question: r.nextQuestion!, answered: false }]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  if (version === null) {
    return <div className="content"><Empty title="No resume yet">Score a resume first, then dig for the impact behind it.</Empty></div>;
  }

  if (!sessionId) {
    return (
      <div className="content">
        <p className="eyebrow">Improve · step 1</p>
        <h1 className="h1">The deep-dive</h1>
        <p className="lede">
          A handful of pointed questions to surface the numbers, ownership, and outcomes your
          resume is hiding. Your answers become your permanent impact bank — reused on every rewrite.
        </p>
        <button className="btn btn--primary" disabled={!claudeOk || busy} onClick={start}>
          <Icon name="improve" size={14} /> {busy ? 'Starting…' : 'Begin the deep-dive'}
        </button>
        {err ? <div className="errbox mt6"><div className="msg">{err}</div></div> : null}
      </div>
    );
  }

  return (
    <div className="content">
      <div className="dd-rail" aria-label="Deep-dive progress">
        {turns.map((t, i) => (
          <span key={i} className={`seg ${t.answered ? 'done' : i === turns.length - 1 && !done ? 'active' : ''}`} />
        ))}
      </div>

      {done ? (
        <div className="dd-wrap">
          <h1 className="dd-q">That&rsquo;s enough to work with.</h1>
          <p className="sec" style={{ marginBottom: 'var(--u8)' }}>
            Your answers were appended to <code className="mono">profile.md</code>. Now rewrite the
            resume so those signals actually show up — every change explained.
          </p>
          <button className="btn btn--primary" onClick={onGoRewrite}>
            <Icon name="arrow" size={14} /> Run the rewrite
          </button>
        </div>
      ) : (
        <div className="dd-wrap">
          <p className="eyebrow">Question {turns.length}</p>
          <h1 className="dd-q">{current}</h1>
          <textarea
            className="dd-textarea" value={answer} autoFocus
            placeholder="Be concrete — a number, a name, what you personally owned."
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit(); }}
            aria-label="Your answer"
          />
          <div className="dd-actions">
            <span className="muted" style={{ fontSize: 12, alignSelf: 'center', marginRight: 'auto' }}>⌘/Ctrl + Enter to send</span>
            <button className="btn btn--primary" disabled={busy || !answer.trim()} onClick={submit}>
              {busy ? 'Thinking…' : 'Next'}
            </button>
          </div>
          {err ? <div className="errbox mt6"><div className="msg">{err}</div></div> : null}
        </div>
      )}
    </div>
  );
}
