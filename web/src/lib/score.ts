// Semantic tone from a normalized score. Bands per DESIGN.md (good/warn/bad).
export type Tone = 'good' | 'warn' | 'bad';

export function toneFor(score: number, max = 10): Tone {
  const pct = max > 0 ? score / max : 0;
  if (pct >= 0.7) return 'good';
  if (pct >= 0.45) return 'warn';
  return 'bad';
}

export function toneColorVar(t: Tone): string {
  return `var(--${t})`;
}

// Rough band descriptor when the machine block doesn't carry one.
export function bandLabel(score: number, max = 10): string {
  const pct = max > 0 ? score / max : 0;
  if (pct >= 0.85) return 'Strong';
  if (pct >= 0.7) return 'Solid';
  if (pct >= 0.55) return 'Passable';
  if (pct >= 0.4) return 'Weak';
  return 'At risk';
}

const ASK_RE = /\[\[ASK:\s*([^\]]*?)\]\]/g;

export function hasAsk(text: string): boolean {
  ASK_RE.lastIndex = 0;
  return ASK_RE.test(text);
}

// Split a string into text + ASK-placeholder tokens for inline chip rendering.
export interface AskSegment { type: 'text' | 'ask'; value: string; }
export function splitAsk(text: string): AskSegment[] {
  const out: AskSegment[] = [];
  let last = 0;
  ASK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASK_RE.exec(text)) !== null) {
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push({ type: 'ask', value: (m[1] || '').trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

// Canonical dimension labels — mirror the `label` fields in
// rubrics/sde-switcher.yaml. The rubric ids are snake_case; a bare
// CSS `text-transform: capitalize` mangles them ("ats_hygiene" → "Ats
// Hygiene", drops the "&"), so labels are resolved here and rendered
// verbatim. Unknown ids fall back to a humanized id.
export const DIMENSION_LABELS: Record<string, string> = {
  impact_quantification: 'Impact & quantification',
  scope_ownership: 'Scope & ownership',
  technical_depth: 'Technical depth',
  communication_clarity: 'Communication & clarity',
  ats_hygiene: 'ATS hygiene',
};

// Prefer the label the server enriched onto the dimension (works for ANY
// rubric); fall back to the built-in map (sde-switcher ids), then a humanized
// id. `label` wins so role profiles you add show correct names with no code change.
export function dimensionLabel(id: string, label?: string): string {
  if (label && label.trim()) return label.trim();
  return DIMENSION_LABELS[id] ?? id.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
