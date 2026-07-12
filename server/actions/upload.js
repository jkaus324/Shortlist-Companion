// upload.js — the `upload` action.
//
// Flow (API.md): multipart resume file (PDF/docx/md) → store the raw bytes under
// workspace/resumes/v0/upload.<ext> → run the parse step (from prompts/score.md
// — "you parse it yourself") so the model reads the raw document and writes the
// canonical workspace/resumes/v0/resume.md, plus meta.yaml for the v0 DAG node.
//
// The heavy multipart handling lives in server.js (multer); this receives the
// already-saved file descriptor and orchestrates the parse + SSE.

import { extname } from 'node:path';
import * as sse from '../lib/sse.js';
import { runClaude, ClaudeError } from '../lib/claude.js';
import { FALLBACK, contextBlock, yamlDump } from './common.js';
import { writeFileSafe, existsSafe, readFileSafe } from '../lib/workspace.js';

/**
 * @param {object} o
 * @param {string} o.runId
 * @param {string} o.uploadRelPath   workspace-relative path to the saved raw file
 * @param {string} o.originalName     the user's original filename (for ext hints)
 */
export async function runUpload({ runId, uploadRelPath, originalName }) {
  try {
    if (!uploadRelPath) throw new Error('no file was uploaded');
    sse.progress(runId, 'Received your resume — parsing…');

    const ext = (extname(originalName || uploadRelPath) || '').toLowerCase();

    // If the upload is already Markdown, we can seed resume.md directly and
    // still let the model normalize it. For PDF/DOCX the model MUST parse.
    const ctx = contextBlock([
      `- A resume file was uploaded to \`workspace/${uploadRelPath}\` (original name: ${originalName || 'resume' + ext}).`,
      '- PARSE STEP ONLY: read that raw file yourself (you can read PDF/DOCX/MD directly) and extract its text + structure.',
      '- Write the canonical, template-agnostic Markdown to `workspace/resumes/v0/resume.md`.',
      '- Do NOT score it and do NOT invent content — this is a faithful parse of what the file contains.',
      '- Preserve sections, roles, employers, dates, and bullets exactly as written.',
    ]);

    sse.progress(runId, 'Extracting text and structure…');
    await runClaude({
      // Reuse the score prompt (its Inputs section defines the self-parse
      // behavior). The context above scopes it to parse-only.
      promptFile: 'prompts/score.md',
      extraInput: ctx,
      onToken: (t) => sse.token(runId, t),
      onProgress: (m) => sse.progress(runId, m),
    });

    // Ensure the parsed resume exists; if the model didn't write it, fail loudly.
    if (!existsSafe('resumes/v0/resume.md')) {
      throw new Error('parse step did not produce resumes/v0/resume.md');
    }

    // Write / refresh the v0 DAG node. Keep an existing created stamp if present.
    let created = new Date().toISOString();
    if (existsSafe('resumes/v0/meta.yaml')) {
      try {
        const prev = readFileSafe('resumes/v0/meta.yaml');
        const m = /created:\s*(\S+)/.exec(prev);
        if (m) created = m[1];
      } catch {
        /* ignore */
      }
    }
    const meta = { version: 0, parent: null, reason: 'upload', created };
    writeFileSafe('resumes/v0/meta.yaml', yamlDump(meta));

    sse.done(runId, {
      wrote: ['resumes/v0/resume.md', 'resumes/v0/meta.yaml'],
      result: { resumeVersion: 0 },
    });
  } catch (err) {
    sse.fail(runId, describe(err), FALLBACK.upload);
  }
}

function describe(err) {
  if (err instanceof ClaudeError) {
    if (err.code === 'ENOENT') return 'Claude CLI not found — cannot parse the upload.';
    return `Parsing failed: ${err.message}`;
  }
  return err && err.message ? err.message : 'upload action failed';
}
