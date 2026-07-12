// First-run landing / overview. Shown automatically on an empty workspace (until
// dismissed via localStorage), and reachable anytime from the sidebar "How it
// works" link. Leads with THE TRANSFORMATION — the real shipped before→after —
// then the 4-step loop, the trust points, and a secondary CTA. Tokens only;
// reuses the why-diff visual language. No new deps, reduced-motion aware.
import { Icon } from '../components/Icon';

// The strongest before→after pairs from the shipped anonymized example
// (examples/workspace/resumes/v1/changes.md). Safe to embed illustratively.
const HERO_DIFF = {
  title: 'A payments bullet, rewritten',
  before: 'Worked on bug fixes and enhancements in the payments module as part of the team.',
  after:
    'Owned the refunds sub-module end-to-end (design, implementation, on-call) for a banking platform processing ~40,000 refund requests/day at month-end peak.',
  why: 'Killed the duty-verb and “as part of the team” language; established individual ownership and put a scale number on it — the exact signal the score said was missing.',
};

const STEPS: { n: string; icon: string; title: string; line: string; gets: string }[] = [
  {
    n: '01',
    icon: 'score',
    title: 'Score',
    line: 'A rubric verdict in a screener’s voice — plus your top-3 fixes.',
    gets: 'You get: an honest read on where you stand.',
  },
  {
    n: '02',
    icon: 'improve',
    title: 'Improve',
    line: '8–15 targeted questions surface hidden impact, then a side-by-side why-diff.',
    gets: 'You get: stronger bullets, every change justified.',
  },
  {
    n: '03',
    icon: 'tailor',
    title: 'Find jobs',
    line: 'Search real openings from company boards, then let your profile rank each by fit.',
    gets: 'You get: the roles you can actually land, not the whole internet.',
  },
  {
    n: '04',
    icon: 'tailor',
    title: 'Tailor & apply',
    line: 'Pursue a role → gap analysis, fit score, a tailored version, cover note, and a submit-ready packet.',
    gets: 'You get: an application to review and send — never auto-submitted.',
  },
  {
    n: '05',
    icon: 'export',
    title: 'Export',
    line: 'Typst → an ATS-safe PDF: single column, no tables, standard fonts.',
    gets: 'You get: a file that parses cleanly on the other side.',
  },
];

const TRUST: { title: string; line: string }[] = [
  {
    title: 'Local-first',
    line: 'Zero network calls except the Claude you already run. No telemetry, no accounts — your resume stays on your disk.',
  },
  {
    title: 'Runs on your own Claude',
    line: 'Bring your own Claude Code / CLI. No API keys to manage, no per-use cost.',
  },
  {
    title: 'Never fabricates',
    line: 'It will not invent a metric or achievement you didn’t give it. Where a fact is missing you see an [[ASK]] marker — not a guess.',
  },
];

export function LandingView({ onGetStarted }: { onGetStarted: () => void }) {
  return (
    <div className="landing">
      <div className="content">
        {/* ── Hero: the transformation ── */}
        <p className="eyebrow">Shortlist Companion</p>
        <h1 className="landing-hero-h1">Fix why you&rsquo;re not getting shortlisted.</h1>
        <p className="lede">
          Companies use AI to reject you in ~6 seconds. This copilot mines your real impact,
          scores your resume the way a screener actually reads it, and rewrites the material —
          not just the packaging. Here&rsquo;s what that looks like.
        </p>

        <article className="landing-diff" aria-label="Example transformation">
          <div className="diff-title">{HERO_DIFF.title}</div>
          <div className="label">Before</div>
          <div className="diff-before">{HERO_DIFF.before}</div>
          <div className="label">After</div>
          <div className="diff-after">{HERO_DIFF.after}</div>
          <div className="diff-meta">
            <div className="diff-why"><b>Why.</b> {HERO_DIFF.why}</div>
          </div>
        </article>

        <div className="landing-cta">
          <button className="btn btn--primary landing-cta-btn" onClick={onGetStarted}>
            <Icon name="score" size={15} /> Get started — score my resume
          </button>
          <span className="landing-cta-sub">Drop in a PDF, DOCX, or Markdown. Nothing leaves this machine.</span>
        </div>

        {/* ── The 4-step loop ── */}
        <h2 className="h2">The loop</h2>
        <p className="sec landing-section-lede">
          Drop in a resume, then work the loop as many times as you like. Each step names what you get.
        </p>
        <ol className="landing-steps">
          {STEPS.map((s) => (
            <li className="landing-step" key={s.n}>
              <span className="landing-step-n">{s.n}</span>
              <span className="landing-step-icon"><Icon name={s.icon} size={16} /></span>
              <div className="landing-step-body">
                <div className="landing-step-title">{s.title}</div>
                <div className="landing-step-line">{s.line}</div>
                <div className="landing-step-gets">{s.gets}</div>
              </div>
            </li>
          ))}
        </ol>

        {/* ── Why it's different / trust ── */}
        <h2 className="h2">Why it&rsquo;s different</h2>
        <div className="landing-trust">
          {TRUST.map((t) => (
            <div className="landing-trust-item" key={t.title}>
              <div className="landing-trust-title">{t.title}</div>
              <div className="landing-trust-line">{t.line}</div>
            </div>
          ))}
        </div>

        {/* ── Secondary CTA + footer ── */}
        <div className="landing-foot">
          <div className="landing-foot-cta">
            <button className="btn btn--primary landing-cta-btn" onClick={onGetStarted}>
              <Icon name="score" size={15} /> Get started
            </button>
          </div>
          <div className="landing-foot-note sec">
            The dashboard just renders human-readable files under <span className="mono">workspace/</span>.
            Prefer the terminal? Every action runs in a bare agent session — see <span className="mono">AGENTS.md</span>.
          </div>
        </div>
      </div>
    </div>
  );
}
