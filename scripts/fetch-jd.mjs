#!/usr/bin/env node
// fetch-jd.mjs — the ONLY networked script (allowlisted in check-egress.mjs).
//
// Usage:  node scripts/fetch-jd.mjs <url>
//   Fetches a job-description page, extracts the main content, and prints clean
//   markdown-ish text to stdout. On any failure it prints a clear message to
//   stderr and exits 1 — the server then falls back to "paste the JD text".
//
// Security posture (this file is the single hole in the privacy wall, so it is
// paranoid):
//   * SSRF GUARD — only http/https; DNS-resolve the host and reject if ANY
//     resolved address is private/loopback/link-local/etc.; re-check on every
//     redirect hop (redirects are followed manually).
//   * Desktop User-Agent, 15s timeout, 3MB size cap, max 5 redirects.
//   * Charset-aware decode; main-content extraction (Firecrawl-style tag
//     denylist, prefer <main>/<article>); relative→absolute link rewrite.
//
// Dependency: node-html-parser (small, dependency-light HTML → DOM).

import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { parse as parseHtml } from 'node-html-parser';

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 3 * 1024 * 1024; // 3MB
const MAX_REDIRECTS = 5;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// --- SSRF guard --------------------------------------------------------------

/** True if an IPv4/IPv6 literal is private, loopback, link-local, or otherwise
 *  not safe to fetch from a local tool. */
export function isBlockedIp(ip) {
  const type = net.isIP(ip);
  if (type === 4) return isBlockedIp4(ip);
  if (type === 6) return isBlockedIp6(ip.toLowerCase());
  return true; // not a valid IP → block
}

function isBlockedIp4(ip) {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 & 192.0.2.0/24 (test)
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51) return true; // 198.51.100.0/24 test
  if (a === 203 && b === 0) return true; // 203.0.113.0/24 test
  if (a >= 224) return true; // multicast + reserved (224+)
  return false;
}

function isBlockedIp6(ip) {
  // Normalize IPv4-mapped (::ffff:1.2.3.4) → check the v4 part.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return isBlockedIp4(mapped[1]);
  if (ip === '::' || ip === '::1') return true; // unspecified / loopback
  if (ip.startsWith('fe80')) return true; // link-local
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 unique-local
  if (ip.startsWith('ff')) return true; // multicast
  if (ip.startsWith('::ffff:')) return true; // any other v4-mapped literal form
  if (ip.startsWith('2001:db8')) return true; // documentation
  if (ip.startsWith('64:ff9b')) return true; // NAT64
  return false;
}

/** Resolve a hostname (or accept an IP literal) and ensure every address is
 *  public. Throws if the host resolves to (or is) a blocked address. */
async function assertPublicHost(hostname) {
  // Bare IP literal in the URL — check directly.
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) throw new Error(`blocked address: ${hostname}`);
    return;
  }
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    throw new Error(`blocked host: ${hostname}`);
  }
  let addrs;
  try {
    addrs = await dns.lookup(hostname, { all: true });
  } catch (e) {
    throw new Error(`DNS resolution failed for ${hostname}: ${e.message}`);
  }
  if (!addrs || addrs.length === 0) throw new Error(`no addresses for ${hostname}`);
  for (const { address } of addrs) {
    if (isBlockedIp(address)) {
      throw new Error(`${hostname} resolves to a private/blocked address (${address})`);
    }
  }
}

function validateUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`not a valid URL: ${raw}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`only http(s) URLs are allowed (got ${u.protocol})`);
  }
  return u;
}

// --- fetching (manual redirect following, guard on every hop) ----------------

async function fetchGuarded(startUrl) {
  let current = validateUrl(startUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertPublicHost(current.hostname);

      const res = await fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });

      // Manual redirect handling so we can re-run the SSRF guard on the target.
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const loc = res.headers.get('location');
        const next = new URL(loc, current.href); // resolve relative redirects
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
          throw new Error(`redirect to non-http(s) target blocked: ${next.href}`);
        }
        current = next;
        continue;
      }

      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for ${current.href}`);

      const { text, charset } = await readCapped(res);
      return { html: text, finalUrl: current.href, charset };
    }
    throw new Error(`too many redirects (>${MAX_REDIRECTS})`);
  } finally {
    clearTimeout(timer);
  }
}

/** Read a response body with a hard byte cap, decoding per the declared charset. */
async function readCapped(res) {
  const contentType = res.headers.get('content-type') || '';
  const charset = (/charset=([^;]+)/i.exec(contentType)?.[1] || 'utf-8').trim().toLowerCase();

  const reader = res.body?.getReader?.();
  const chunks = [];
  let total = 0;

  if (reader) {
    // Stream so we can abort once we exceed the cap.
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        try { await reader.cancel(); } catch {}
        throw new Error(`response exceeded size cap (${MAX_BYTES} bytes)`);
      }
      chunks.push(value);
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) throw new Error(`response exceeded size cap (${MAX_BYTES} bytes)`);
    chunks.push(buf);
    total = buf.byteLength;
  }

  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }

  let decoded;
  try {
    decoded = new TextDecoder(charset).decode(merged);
  } catch {
    decoded = new TextDecoder('utf-8').decode(merged); // fallback for unknown labels
  }
  return { text: decoded, charset };
}

// --- main-content extraction (Firecrawl-inspired onlyMainContent) ------------

// Tags whose subtrees are never job-description content.
const DENYLIST_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe',
  'nav', 'header', 'footer', 'aside', 'form', 'button', 'input', 'select',
  'textarea', 'label', 'link', 'meta', 'head', 'dialog', 'menu',
]);

// Attribute substrings (id/class/role) that usually mark chrome, not content.
const DENYLIST_HINTS = [
  'nav', 'menu', 'footer', 'header', 'cookie', 'consent', 'banner', 'subscribe',
  'newsletter', 'sidebar', 'social', 'share', 'breadcrumb', 'advert', 'promo',
  'related', 'recommend', 'popup', 'modal', 'skip-link',
];

function looksLikeChrome(node) {
  const attrs = node.rawAttributes || {};
  const hay = `${attrs.id || ''} ${attrs.class || ''} ${attrs.role || ''}`.toLowerCase();
  if (!hay.trim()) return false;
  return DENYLIST_HINTS.some((h) => hay.includes(h));
}

/** Rewrite relative href/src to absolute using the final URL. */
function absolutizeLinks(root, baseUrl) {
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!href) continue;
    try {
      a.setAttribute('href', new URL(href, baseUrl).href);
    } catch {
      /* leave as-is */
    }
  }
}

/** Extract clean text from a DOM root, preserving basic block structure. */
function extractText(node, out) {
  if (!node) return;
  const tag = (node.rawTagName || '').toLowerCase();

  if (node.nodeType === 3) {
    // text node
    const t = node.rawText ? decodeEntities(node.rawText) : '';
    if (t.trim()) out.push({ type: 'text', text: t });
    return;
  }
  if (DENYLIST_TAGS.has(tag)) return;
  if (looksLikeChrome(node)) return;

  const HEADING = /^h[1-6]$/;
  const isBlock = /^(p|div|section|article|main|ul|ol|table|tr|br|hr)$/.test(tag) || HEADING.test(tag);
  const isListItem = tag === 'li';

  if (tag === 'br' || tag === 'hr') {
    out.push({ type: 'break' });
    return;
  }

  if (HEADING.test(tag)) {
    const level = Number(tag[1]);
    const txt = collapse(node.text ? decodeEntities(node.text) : '');
    if (txt) out.push({ type: 'heading', level, text: txt });
    return;
  }

  if (isListItem) {
    const txt = collapse(node.text ? decodeEntities(node.text) : '');
    if (txt) out.push({ type: 'li', text: txt });
    return;
  }

  const children = node.childNodes || [];
  if (isBlock) out.push({ type: 'break' });
  for (const child of children) extractText(child, out);
  if (isBlock) out.push({ type: 'break' });
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(Number(d)); } catch { return ''; }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; }
    });
}

function collapse(s) {
  return s.replace(/\s+/g, ' ').trim();
}

/** Turn the token stream into clean markdown-ish text. */
function tokensToText(tokens) {
  const lines = [];
  let buf = '';

  const flush = () => {
    const c = collapse(buf);
    if (c) lines.push(c);
    buf = '';
  };

  for (const tok of tokens) {
    if (tok.type === 'text') {
      buf += (buf ? ' ' : '') + tok.text;
    } else if (tok.type === 'break') {
      flush();
    } else if (tok.type === 'heading') {
      flush();
      lines.push(`${'#'.repeat(Math.min(6, Math.max(1, tok.level)))} ${tok.text}`);
    } else if (tok.type === 'li') {
      flush();
      lines.push(`- ${tok.text}`);
    }
  }
  flush();

  // Collapse >2 consecutive blank lines and trim.
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractMainContent(html, baseUrl) {
  const root = parseHtml(html, {
    lowerCaseTagName: true,
    comment: false,
    blockTextElements: { script: false, style: false, noscript: false },
  });

  // Prefer semantic containers, in priority order.
  const preferred =
    root.querySelector('main') ||
    root.querySelector('article') ||
    root.querySelector('[role="main"]') ||
    root.querySelector('#content, #main, .content, .job, .job-description, .description') ||
    root.querySelector('body') ||
    root;

  absolutizeLinks(preferred, baseUrl);

  const tokens = [];
  extractText(preferred, tokens);
  let text = tokensToText(tokens);

  // If main-content extraction produced almost nothing, retry on <body> whole.
  if (text.length < 200 && preferred !== root) {
    const body = root.querySelector('body') || root;
    const t2 = [];
    extractText(body, t2);
    const alt = tokensToText(t2);
    if (alt.length > text.length) text = alt;
  }

  // Title as an H1 if the content lacks a leading heading.
  const title = collapse(root.querySelector('title')?.text || '');
  if (title && !/^#/.test(text)) text = `# ${title}\n\n${text}`;

  return text;
}

// --- entrypoint --------------------------------------------------------------

async function main() {
  const url = process.argv[2];
  if (!url) {
    process.stderr.write('usage: node scripts/fetch-jd.mjs <url>\n');
    process.exit(1);
  }

  const { html, finalUrl } = await fetchGuarded(url);
  const text = extractMainContent(html, finalUrl);

  if (!text || text.trim().length < 40) {
    throw new Error('could not extract meaningful JD text from the page');
  }
  process.stdout.write(text + '\n');
}

// Only run as a CLI; importing this module (tests, server reuse) is side-effect free.
const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  main().catch((err) => {
    process.stderr.write(`fetch-jd failed: ${err.message}\n`);
    process.exit(1);
  });
}
