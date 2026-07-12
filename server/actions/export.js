// export.js — the `export` action. Renders a resume version to an ATS-safe PDF
// via scripts/export-pdf.mjs (Typst under the hood). No AI, but uses the same
// SSE run shape so the client handles it uniformly. `done` includes pdfPath.

import { relative } from 'node:path';
import * as sse from '../lib/sse.js';
import { FALLBACK } from './common.js';
import { resolveWorkspace } from '../lib/workspace.js';

// INTEGRATION: export-pdf.mjs exports exportPdf({resumeVersion, slug, template, paper})
// → { pdfPath (absolute), warnings[] }. Imported directly (in-process, no spawn).
import { exportPdf } from '../../scripts/export-pdf.mjs';

/** @param {object} o { runId, resumeVersion, slug, template, paper } */
export async function runExport({ runId, resumeVersion, slug, template, paper }) {
  try {
    sse.progress(runId, `Rendering v${resumeVersion}${slug ? ` for ${slug}` : ''} to PDF…`);

    const { pdfPath, warnings } = await exportPdf({ resumeVersion, slug, template, paper });

    // Expose the PDF as a path the /exports static route can serve: the file
    // lives under workspace/exports/, so the served URL is /exports/<basename>.
    const wsRoot = resolveWorkspace();
    let rel = pdfPath;
    try {
      rel = relative(wsRoot, pdfPath); // e.g. exports/v1-uber-sde2.pdf
    } catch {
      /* keep absolute */
    }
    const fileName = rel.split(/[\\/]/).pop();
    const servedUrl = `/exports/${fileName}`;

    for (const w of warnings || []) sse.progress(runId, w);

    sse.done(runId, {
      wrote: [rel],
      result: { pdfPath: servedUrl, absolutePath: pdfPath, warnings: warnings || [] },
    });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK.export);
  }
}

function describe(err) {
  const msg = err && err.message ? err.message : 'export failed';
  if (/typst/i.test(msg) && /not found|ENOENT/i.test(msg)) {
    return 'Typst is not installed — install it (`brew install typst`) to export PDFs.';
  }
  return msg;
}
