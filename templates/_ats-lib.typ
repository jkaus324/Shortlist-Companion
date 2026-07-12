// _ats-lib.typ — shared ATS-safe rendering used by ats-clean.typ and
// ats-compact.typ. Not a template itself (leading underscore = internal).
//
// The template variants differ ONLY in spacing/size knobs (`opts`); the
// ATS-safety rules are enforced here once, so a new variant can never
// accidentally introduce a table, column, or graphic. See templates/README.md.

// Default spacing/size knobs. A variant overrides only what it needs.
#let default-opts = (
  base-size: 10.5pt,
  name-size: 18pt,
  heading-size: 11.5pt,
  contact-size: 10pt,
  leading: 0.62em,
  par-spacing: 0.62em,
  list-spacing: 0.5em,
  entry-above: 0.5em,
  section-above: 0.35em,
  margin: (x: 0.85in, y: 0.8in),
  rule: true, // draw the hairline under section headings
)

// --- inline runs -------------------------------------------------------------
// Each run is { text: str, bold?: bool, url?: str }.
#let render-runs(runs) = {
  for run in runs {
    let body = run.at("text", default: "")
    let url = run.at("url", default: none)
    let node = if run.at("bold", default: false) { strong(body) } else { body }
    if url != none and url != "" {
      link(url)[#node]
    } else {
      node
    }
  }
}

#let render-inline(content) = render-runs(content)

// --- the renderer ------------------------------------------------------------
#let ats-render(model, paper: "us-letter", opts: (:)) = {
  let o = default-opts + opts // caller values win

  set document(
    title: model.at("name", default: "Resume"),
    author: model.at("name", default: ""),
  )
  set page(paper: paper, margin: o.margin)
  set text(
    font: ("Liberation Sans", "Arial", "Helvetica", "Helvetica Neue", "DejaVu Sans"),
    size: o.base-size,
    fill: black,
    lang: "en",
  )
  set par(justify: false, leading: o.leading, spacing: o.par-spacing)
  set list(marker: [•], indent: 0pt, body-indent: 0.5em, spacing: o.list-spacing)
  show link: it => underline(it)

  let section-heading(title) = {
    v(o.section-above)
    block(above: 0.2em, below: 0.35em)[
      #text(size: o.heading-size, weight: "bold", tracking: 0.04em)[#upper(title)]
      #if o.rule [
        #v(0.15em)
        #line(length: 100%, stroke: 0.5pt + black)
      ]
    ]
  }

  let render-block(b) = {
    let kind = b.at("type", default: "paragraph")
    if kind == "paragraph" {
      par(render-inline(b.at("content", default: ())))
    } else if kind == "bullets" {
      list(..b.at("items", default: ()).map(it => render-inline(it)))
    } else if kind == "entry" {
      let title = b.at("title", default: ())
      let meta = b.at("meta", default: ())
      block(above: o.entry-above, below: 0.2em)[
        #text(weight: "bold")[#render-inline(title)]
        #if meta != () and meta != none [
          #linebreak()
          #emph(render-inline(meta))
        ]
      ]
      let items = b.at("items", default: ())
      if items.len() > 0 {
        list(..items.map(it => render-inline(it)))
      }
    }
  }

  // header
  align(center)[#text(size: o.name-size, weight: "bold")[#model.at("name", default: "")]]
  let contacts = model.at("contacts", default: ())
  if contacts.len() > 0 {
    v(0.2em)
    align(center)[
      #text(size: o.contact-size)[
        #for (i, c) in contacts.enumerate() {
          if i > 0 { [ #sym.bar.v ] }
          let t = c.at("text", default: "")
          let u = c.at("url", default: none)
          if u != none and u != "" { link(u)[#t] } else { t }
        }
      ]
    ]
  }
  v(0.3em)

  for sec in model.at("sections", default: ()) {
    section-heading(sec.at("heading", default: ""))
    for b in sec.at("blocks", default: ()) {
      render-block(b)
    }
  }
}

// Convenience: read the model + paper from `sys.inputs` (how the exporter
// invokes the templates) and render.
#let ats-render-from-inputs(opts: (:)) = {
  let model = json(sys.inputs.at("data-file"))
  let paper = sys.inputs.at("paper", default: "us-letter")
  ats-render(model, paper: paper, opts: opts)
}
