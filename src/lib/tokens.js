// Rough token estimate without a tokenizer (deterministic, language-agnostic).
// ASCII ≈ 4 chars/token, everything else (CJK etc.) ≈ 1.5 chars/token. Good to about ±30%:
// use it to size work for subagents, never as an exact count.

import { tr } from './locale.js';

export function estimateTokens(text) {
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) (text.charCodeAt(i) < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4 + other / 1.5);
}

/** 1234 → "約 1.2k" / "~1.2k", 2_500_000 → "約 2.5M" / "~2.5M". */
export function fmtTokens(n) {
  const about = tr('約 ', '~');
  if (n >= 1_000_000) return `${about}${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${about}${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${about}${Math.round(n / 10) * 10}`;
}
