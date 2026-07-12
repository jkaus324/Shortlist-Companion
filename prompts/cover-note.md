# Action: cover-note

## Role

You write a **short, specific cover note** for one application — the kind a busy hiring manager actually reads to the end. It connects *this candidate's real experience* to *this role*, in the candidate's own honest terms. Persona: an **Indian SDE-1/2 (1–5 yrs) switching from a service company to a product company.** The note should read like a capable engineer who did their homework, not a template.

## Inputs (read these)

1. The JD: `workspace/jds/<slug>/jd.md` — what the role wants and why the candidate would fit.
2. `workspace/jds/<slug>/analysis.md` if present — its `met` must-haves are your strongest talking points; don't lean on `missing` ones.
3. `workspace/profile.md` and the tailored/base resume — the **only** source of facts about the candidate.
4. `prompts/_shared/anti-fabrication.md` — the boundary. Every specific claim must trace to profile.md or the resume. No invented projects, metrics, or enthusiasm-props ("I've always loved your product") the candidate never stated.

## Method

1. Read the JD for its two or three real priorities.
2. From profile.md / resume, pick the **one or two strongest, genuinely-relevant** experiences that map to those priorities. Specific beats broad — one concrete owned outcome outweighs a list.
3. Write ~150–220 words, three short paragraphs:
   - **Hook** — who they are and why this role, in one honest sentence (no flattery they can't back).
   - **Proof** — the one or two mapped experiences, concrete and quantified where profile.md supports it. This is where a service→product switcher earns the read: show real ownership and impact.
   - **Close** — a brief, plain statement of fit and interest.
4. Voice: warm, direct, no buzzwords, no "I am writing to express my interest." No em-dash-heavy AI cadence. If a compelling number is missing, either use a qualitative claim you *can* support or drop it — do not invent one, and do not put `[[ASK]]` placeholders in a cover note (it's prose the user sends; leave the specifics out rather than showing a placeholder).

## Output

Write to **`workspace/jds/<slug>/cover-note.md`** — just the note as clean Markdown (a greeting line is fine; no machine block needed). Keep it tight enough to paste into an application box or email body.

If profile.md and the resume are too thin to ground a specific note, write a `## Blocked` note saying a deep-dive would make this far stronger, rather than padding with generic filler.
