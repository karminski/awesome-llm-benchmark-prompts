import { openai } from "./openai.js";
import { qwen } from "./qwen.js";
import { deepseek, doubao, glm, mimo } from "./thinking.js";
import { gemini } from "./gemini.js";

const ADAPTERS = {
  OPENAI: openai,
  QWEN: qwen,
  DEEPSEEK: deepseek,
  GLM: glm,
  DOUBAO: doubao,
  MIMO: mimo,
  GEMINI: gemini,
};

export const API_STYLES = Object.keys(ADAPTERS);

export function getAdapter(style) {
  const key = String(style || "OPENAI").trim().toUpperCase();
  const adapter = ADAPTERS[key];
  if (!adapter) {
    throw new Error(`Unknown API_STYLE "${style}". Expected one of: ${API_STYLES.join(", ")}`);
  }
  return adapter;
}
