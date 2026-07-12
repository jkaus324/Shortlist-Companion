# ATS-safe PDF templates

These Typst templates render a résumé to a **clean, ATS-parseable PDF** — the
opposite of the dark dashboard aesthetic in `DESIGN.md`. The PDF must survive an
Applicant Tracking System's text extraction, so the rules below are
non-negotiable and are enforced once in `_ats-lib.typ` (both templates share it).

## The ATS rules these templates enforce

1. **Strict single column.** No `columns()`, `grid`, `table`, or `place`. Many
   ATS parsers read multi-column layouts in the wrong order or drop a column.
2. **Standard fonts only.** We request `Liberation Sans → Arial → Helvetica →
   Helvetica Neue → DejaVu Sans`. All are common, plainly-shaped faces a parser
   handles. No decorative or icon fonts.
3. **Real, selectable text — never images of text.** No logos, headshots, or
   text baked into graphics. Everything is Unicode the parser can copy.
4. **Standard section headings.** Plain uppercase words (`SUMMARY`,
   `EXPERIENCE`, `SKILLS`, `EDUCATION`, `PROJECTS`) so the parser can segment.
5. **Standard bullets.** A real `• ` glyph with a hanging indent — no custom
   bullet graphics or wingding markers.
6. **Links as visible text.** A link shows its label/URL as selectable text
   (underlined), never a clickable icon with no text.
7. **Sensible margins, black-on-white.** No background fills, colored boxes, or
   drop shadows. Generous margins keep the parser from clipping edge text.
8. **Paper-size aware.** `us-letter` (default) or `a4`, passed at compile time.

## How content reaches the template (approach **(a)**: JSON data)

The templates **do not parse Markdown.** `scripts/export-pdf.mjs` parses
`workspace/resumes/v{N}/resume.md` into a structured, already-escaped JSON
"resume model", writes it to a temp file, and passes its path in:

```
typst compile \
  --input data-file=/tmp/…/resume.json \
  --input paper=us-letter \
  --root <project-root> \
  templates/ats-clean.typ \
  workspace/exports/v0.pdf
```

The template reads the model with `json(sys.inputs.at("data-file"))` and renders
plain data. This keeps Markdown special characters and any `[[ASK: …]]`
placeholders out of Typst's markup layer entirely (no injection, no surprise
formatting).

### The resume model (JSON shape)

```jsonc
{
  "name": "Priya Nair",
  "contacts": [ { "text": "priya@example.com", "url": "mailto:…" }, … ],
  "sections": [
    {
      "heading": "SUMMARY",
      "blocks": [
        { "type": "paragraph", "content": [ /* inline runs */ ] },
        { "type": "bullets",   "items": [ [runs], [runs] ] },
        { "type": "entry",     "title": [runs], "meta": [runs], "items": [[runs]] }
      ]
    }
  ]
}
```

An **inline run** is `{ "text": "…", "bold"?: true, "url"?: "…" }`. Text is
pre-escaped for Typst by the exporter.

`[[ASK: …]]` placeholders are rendered **visibly** as a bold `[ASK: …]` chip and
also reported as warnings, so a résumé is never shipped with a hidden gap.

## Templates at launch

| Template          | Use                                             |
| ----------------- | ----------------------------------------------- |
| `ats-clean.typ`   | Default. Comfortable, readable spacing.         |
| `ats-compact.typ` | Same ATS-safety, tighter spacing to fit a page. |

## Adding a template

1. Create `templates/<name>.typ`.
2. `#import "_ats-lib.typ": ats-render-from-inputs` and call it, overriding only
   the spacing/size knobs in `opts` (see `default-opts` in `_ats-lib.typ`).
   **Do not** re-implement layout — that is how ATS-safety stays guaranteed.
3. Add `<name>` to `ALLOWED_TEMPLATES` in `scripts/export-pdf.mjs` (the exporter
   rejects any template not on that allowlist).
4. Verify the output stays single-column with selectable text (copy-paste the
   PDF text and confirm it reads top-to-bottom in order).
