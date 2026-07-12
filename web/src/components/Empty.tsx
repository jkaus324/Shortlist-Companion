import type { ReactNode } from 'react';
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="e-title">{title}</div>
      {children ? <div className="sec">{children}</div> : null}
    </div>
  );
}
