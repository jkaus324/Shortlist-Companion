// Tasteful CTA footer on generated reports (DESIGN.md: not spammy, no ✨).
// UTM-tagged placeholder links; these are the only outbound links and are
// user-initiated navigations, not fetches.
const HUMAN = 'https://example.com/review?utm_source=shortlist-companion&utm_medium=report&utm_campaign=human-review';
const CJ = 'https://example.com/codejunction?utm_source=shortlist-companion&utm_medium=report&utm_campaign=shortlisted';

export function ReportFooter() {
  return (
    <footer className="report-foot">
      <div className="fline">
        AI got you to <b>80%</b> — <a href={HUMAN} target="_blank" rel="noreferrer noopener">book a human review</a> for the last mile.
      </div>
      <div className="fline muted">
        Shortlisted? Sharpen the loop at <a href={CJ} target="_blank" rel="noreferrer noopener">CodeJunction</a>.
      </div>
    </footer>
  );
}
