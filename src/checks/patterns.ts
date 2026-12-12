export const placeholderPattern = /\{\{|\bTODO\b|\bTBD\b/;

export const keyPattern = /^[A-Z]{2,8}-\d{3}$/;

export const kebabPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const agentDeciderPattern =
  /claude|클로드|\bai\b|에이전트|agent|assistant|gpt|codex|copilot|gemini|제미나이|\bllm\b/i;

export const referencePattern = /\bpolicy:([A-Za-z0-9_-]+)/g;

const domainCodePattern = /^[A-Z]{2,8}$/;

/** Upper-case 2-8 letters, and not TODO/TBD: those would make every key and meta line of the domain a placeholder. */
export function isDomainCode(code: string): boolean {
  return domainCodePattern.test(code) && !placeholderPattern.test(code);
}

/** A file name that is only the key in lower case (`greet-001`): not a readable name. */
export const keyLikeNamePattern = /^[a-z]{2,8}-\d{3}$/;

/** A change id `YYYY-MM-DD-<slug>`. */
export const changeIdPattern = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const rulesHashPattern = /^sha256:[0-9a-f]{64}$/;
