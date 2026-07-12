// Tiny inline stroke-icon set (no icon dep). currentColor, 1.5 stroke — hairline feel.
import type { CSSProperties } from 'react';

const paths: Record<string, string> = {
  score: 'M3 13.5 8 8.5l3.5 3.5L21 4.5 M3 20h18',
  improve: 'M12 3v18 M5 10l7-7 7 7',
  tailor: 'M4 7h16 M4 12h10 M4 17h7',
  export: 'M12 15V3 M8 7l4-4 4 4 M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 9v4 M12 17h.01 M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  copy: 'M9 9h10v10H9z M5 15V5h10',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  terminal: 'M4 5l7 7-7 7 M13 19h7',
  sparkNoop: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4',
};

export function Icon({ name, size = 16, style }: { name: string; size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
      style={style} aria-hidden="true">
      <path d={paths[name] ?? paths.check} />
    </svg>
  );
}
