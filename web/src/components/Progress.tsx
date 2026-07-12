// SSE progress line + optional live token stream.
export function Progress({ message, tokens }: { message: string; tokens?: string }) {
  return (
    <div>
      <div className="progress" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span>{message || 'Working…'}</span>
      </div>
      {tokens ? <div className="token-stream" aria-hidden="true">{tokens}</div> : null}
    </div>
  );
}
