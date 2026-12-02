// Rough token estimate without a tokenizer (deterministic, language-agnostic).
// ASCII ≈ 4 chars/token, everything else (CJK etc.) ≈ 1.5 chars/token. Good to about ±30%:
// use it to size work for subagents, never as an exact count.

export function estimateTokens(text) {
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) (text.charCodeAt(i) < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4 + other / 1.5);
}

/** 1234 → "約 1.2k", 2_500_000 → "約 2.5M". */
export function fmtTokens(n) {
  if (n >= 1_000_000) return `約 ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `約 ${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `約 ${Math.round(n / 10) * 10}`;
}
