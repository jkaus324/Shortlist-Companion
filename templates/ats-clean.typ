// ats-clean.typ — the default ATS-safe resume template for Shortlist Companion.
//
// CONTRACT (see templates/README.md and scripts/export-pdf.mjs):
//   The exporter parses workspace/resumes/v{N}/resume.md into a structured
//   JSON "resume model" and passes its path to this template:
//       typst compile --input data-file=<abs.json> --input paper=us-letter \
//                     templates/ats-clean.typ out.pdf
//   This template NEVER parses markdown; it renders already-structured,
//   already-escaped text. That is what keeps the PDF ATS-parseable.
//
// ATS rules (enforced in _ats-lib.typ, shared with ats-compact.typ):
//   * Strict SINGLE COLUMN — no columns()/grid/table/place.
//   * Standard fonts (Liberation Sans / Arial / Helvetica fallbacks).
//   * Real "• " bullets with hanging indent; plain uppercase headings.
//   * Links render as visible, selectable text — never icons.
//   * Generous margins, black-on-white, no boxes/fills/graphics.
//
// "clean" = comfortable, readable spacing (the default). For a denser one-page
// fit with the SAME ATS-safety, use ats-compact.typ.

#import "_ats-lib.typ": ats-render-from-inputs

#ats-render-from-inputs()
