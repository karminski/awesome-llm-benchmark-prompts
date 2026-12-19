import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const TURN_RE = /^\s*<!--\s*turn\s*-->\s*$/gm;

export function splitTurns(text) {
  const turns = String(text)
    .replace(/^\uFEFF/, "")
    .split(TURN_RE)
    .map((part) => part.trim())
    .filter(Boolean);
  if (turns.length === 0) throw new Error("Prompt file is empty");
  return turns;
}

async function isFile(file) {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

function stem(name) {
  return name.replace(/\.md$/i, "");
}

/**
 * Resolve a prompt spec against a directory.
 * Accepts a path, a file name, `prompt-<name>`, or a unique suffix such as `elephant-v2`.
 * @param {string} spec
 * @param {string} promptDir
 */
export async function resolvePrompt(spec, promptDir) {
  const directCandidates = [];
  if (path.isAbsolute(spec)) directCandidates.push(spec);
  else {
    directCandidates.push(path.resolve(process.cwd(), spec));
    directCandidates.push(path.resolve(promptDir, spec));
    if (!spec.toLowerCase().endsWith(".md")) {
      directCandidates.push(path.resolve(promptDir, `${spec}.md`));
    }
  }
  for (const candidate of directCandidates) {
    if (await isFile(candidate)) return loadPrompt(candidate);
  }

  let names;
  try {
    names = (await readdir(promptDir)).filter((name) => name.toLowerCase().endsWith(".md"));
  } catch {
    throw new Error(`Prompt directory not found: ${promptDir}`);
  }

  const query = stem(path.basename(spec)).replace(/^prompt-/, "");
  const exact = names.filter((name) => {
    const base = stem(name);
    return base === stem(path.basename(spec)) || base === query || base === `prompt-${query}`;
  });
  let matches = exact;
  if (matches.length === 0) {
    matches = names.filter((name) => {
      const base = stem(name);
      return base === query || base.endsWith(`-${query}`) || base.endsWith(query);
    });
  }
  if (matches.length === 1) return loadPrompt(path.join(promptDir, matches[0]));
  if (matches.length === 0) throw new Error(`Prompt not found: ${spec} (looked in ${promptDir})`);
  throw new Error(`Prompt "${spec}" matches more than one file: ${matches.join(", ")}`);
}

export async function loadPrompt(file) {
  const text = await readFile(file, "utf8");
  const name = stem(path.basename(file));
  return { name, file: path.resolve(file), turns: splitTurns(text) };
}
