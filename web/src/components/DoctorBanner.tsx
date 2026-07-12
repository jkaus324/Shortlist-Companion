// Per-tool banner when an external tool is missing (GET /api/doctor).
// `tool` scopes the banner to the current feature: 'claude' | 'typst'.
import type { Doctor } from '../api/types';
import { Icon } from './Icon';

export function DoctorBanner({ doctor, tool }: { doctor: Doctor | null; tool: 'claude' | 'typst' }) {
  if (!doctor) return null;
  const t = doctor[tool];
  if (!t || t.ok) return null;
  const label = tool === 'claude' ? 'Claude CLI' : 'Typst';
  return (
    <div className="banner" role="status">
      <Icon name="alert" size={15} style={{ color: 'var(--warn)' }} />
      <span>
        <span className="b-tool">{label} not found.</span>{' '}
        {tool === 'claude'
          ? 'AI actions are disabled — existing files still render.'
          : 'Export is disabled — everything else works.'}
        {t.hint ? <> Install with <code>{t.hint}</code>.</> : null}
        {' '}<span className="muted">Or run the equivalent step in your terminal.</span>
      </span>
    </div>
  );
}
