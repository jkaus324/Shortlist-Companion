// ats-compact.typ — a denser ATS-safe variant of ats-clean.typ.
//
// Identical ATS-safety guarantees (single column, standard fonts, real
// bullets, plain headings, selectable text — all enforced in _ats-lib.typ).
// The ONLY difference is tighter spacing/margins and slightly smaller type, to
// help a content-heavy resume land on a single page. Same JSON contract and
// same invocation as ats-clean.typ (see templates/README.md).

#import "_ats-lib.typ": ats-render-from-inputs

#ats-render-from-inputs(opts: (
  base-size: 10pt,
  name-size: 16pt,
  heading-size: 10.5pt,
  contact-size: 9pt,
  leading: 0.5em,
  par-spacing: 0.5em,
  list-spacing: 0.35em,
  entry-above: 0.35em,
  section-above: 0.25em,
  margin: (x: 0.7in, y: 0.6in),
))
