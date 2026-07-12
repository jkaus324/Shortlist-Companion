# Fonts — self-hosted, privacy-first

Per the project privacy ethos (`CLAUDE.md` rule 5: local-first, no data leaves the
machine), we do **not** load fonts from Google Fonts / any CDN at runtime. A CDN
`<link>` would leak the user's IP + a request every page load to a third party —
unacceptable for a tool that judges someone's private resume.

## Approach

`fonts.css` declares `@font-face` for three families, served from THIS folder
(bundled by Vite, same-origin only):

| family        | role                        | file expected                     |
|---------------|-----------------------------|-----------------------------------|
| Fraunces      | editorial display headings  | `Fraunces-VariableFont.woff2`     |
| Inter         | body (with `ss03`)          | `Inter-VariableFont.woff2`        |
| JetBrains Mono| scores / diffs / numbers    | `JetBrainsMono-VariableFont.woff2`|

Drop the `.woff2` files here at packaging time (all three are OFL-licensed and
redistributable). Until then, the stack degrades gracefully to the CSS fallbacks
declared in `tokens.css`:

- Fraunces → `Georgia, 'Times New Roman', serif`
- Inter    → `system-ui, -apple-system, sans-serif`
- JetBrains Mono → `ui-monospace, 'SF Mono', Menlo, monospace`

`font-display: swap` keeps first paint instant. No layout shift risk on numbers
because tabular figures are enforced via `font-variant-numeric: tabular-nums`,
which the mono fallbacks also honor.

## Fetching the files (run manually, off the egress-guarded path)

```
# these are the upstream OFL sources; download once, commit the woff2s
# Fraunces:        https://github.com/undercasetype/Fraunces
# Inter:           https://github.com/rsms/inter
# JetBrains Mono:  https://github.com/JetBrains/JetBrainsMono
```
