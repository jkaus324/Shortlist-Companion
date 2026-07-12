// Renders text with [[ASK: …]] placeholders as inline ember chips — clearly NOT
// final copy (DESIGN.md: "clearly not-final").
import { splitAsk } from '../lib/score';

export function AskText({ text }: { text: string }) {
  return (
    <>
      {splitAsk(text).map((seg, i) =>
        seg.type === 'text' ? (
          <span key={i}>{seg.value}</span>
        ) : (
          <span key={i} className="ask-chip" title="You need to supply this fact — it is not final text.">
            needs your input{seg.value ? <span className="ask-hint">: {seg.value}</span> : null}
          </span>
        ),
      )}
    </>
  );
}
