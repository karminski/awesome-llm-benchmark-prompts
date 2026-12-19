const OPEN_SOURCE = "^```(html|htm|python|py|javascript|js|typescript|ts|jsx|tsx|css)\\b.*$";
const CLOSE_RE = /^```[ \t]*$/m;

const EXTENSIONS = {
  html: "html",
  htm: "html",
  python: "py",
  py: "py",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  jsx: "jsx",
  tsx: "tsx",
  css: "css",
};

export function sanitizeFilePart(value) {
  const cleaned = String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/_+/g, "_")
    .replace(/^[.\s_-]+|[.\s]+$/g, "");
  return cleaned || "unnamed";
}

/**
 * `{prompt}-{model}-{effort|default}-runs-{n}`
 */
export function buildFileBase(promptName, modelName, effort, run) {
  const effortPart = effort && String(effort).trim() ? String(effort).trim() : "default";
  return [promptName, modelName, effortPart, "runs", String(run)].map(sanitizeFilePart).join("-");
}

/**
 * Use the last fenced block of a known language. The block ends at the next
 * closing fence on its own line. A missing closer marks the block truncated.
 * @param {string} text
 * @returns {{lang: string, ext: string, code: string, truncated: boolean} | null}
 */
export function extractCode(text) {
  if (!text) return null;
  const source = String(text).replace(/\r\n/g, "\n");
  const openRe = new RegExp(OPEN_SOURCE, "gim");
  let last = null;
  let match;
  while ((match = openRe.exec(source))) last = match;
  if (!last) return null;
  const lang = last[1].toLowerCase();
  let bodyStart = last.index + last[0].length;
  if (source[bodyStart] === "\n") bodyStart += 1;
  const rest = source.slice(bodyStart);
  const close = CLOSE_RE.exec(rest);
  let code;
  let truncated = false;
  if (!close) {
    code = rest;
    truncated = true;
  } else {
    code = rest.slice(0, close.index);
    if (code.endsWith("\n")) code = code.slice(0, -1);
  }
  if (!code.trim()) return null;
  return { lang, ext: EXTENSIONS[lang] || "txt", code, truncated };
}

/**
 * Recover an unfenced HTML document, as emitted by models that follow
 * "output <!DOCTYPE html> directly" literally. The document runs from the
 * first doctype (or line-leading `<html`) to the last `</html>`; a missing
 * closer marks it truncated.
 * @param {string} text
 * @returns {{lang: string, ext: string, code: string, truncated: boolean} | null}
 */
export function extractBareHtml(text) {
  if (!text) return null;
  const source = String(text).replace(/\r\n/g, "\n");
  const start = source.search(/<!DOCTYPE\s+html/i);
  const begin = start >= 0 ? start : source.search(/^[ \t]*<html[\s>]/im);
  if (begin < 0) return null;
  const rest = source.slice(begin);
  const closeRe = /<\/html\s*>/gi;
  let end = -1;
  let match;
  while ((match = closeRe.exec(rest))) end = match.index + match[0].length;
  const code = (end >= 0 ? rest.slice(0, end) : rest).trim();
  if (!code) return null;
  return { lang: "html", ext: "html", code, truncated: end < 0 };
}

/**
 * Prefer the last turn's visible content: a fenced program first, then an
 * unfenced HTML document. Only then search the full transcript so a block
 * that leaked into thinking can still be recovered; draft snippets in the
 * thinking trace must not win over a bare document in the content.
 * @param {{reasoning?: string, content?: string}[]} turns
 */
export function extractFinalCode(turns) {
  if (!turns?.length) return null;
  const last = turns[turns.length - 1];
  const fromContent = extractCode(last.content || "");
  if (fromContent) return { ...fromContent, source: "content" };
  const fromBare = extractBareHtml(last.content || "");
  if (fromBare) return { ...fromBare, source: "bare" };
  const raw = turns.map((turn) => `${turn.reasoning || ""}\n${turn.content || ""}`).join("\n");
  const fromRaw = extractCode(raw);
  if (fromRaw) return { ...fromRaw, source: "raw" };
  return null;
}
