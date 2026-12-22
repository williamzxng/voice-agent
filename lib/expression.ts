import { spokenNumber } from "./numberCorrection.ts";

// Group thousands without rounding decimals or tiny results.
export function formatNumber(value: number) {
  const [integer, fraction] = String(value).split(".");
  if (String(value).includes("e")) return String(value);
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? grouped + "." + fraction : grouped;
}

export type Token = number | "+" | "−" | "×" | "÷" | "(" | ")";

export function displayExpression(tokens: Token[]) {
  return tokens.map(t => typeof t === "number" ? formatNumber(t) : t)
    .join(" ").replaceAll("( ", "(").replaceAll(" )", ")");
}

// Accept complete infix expressions only. Never strip unknown words from a
// number or silently ignore extra instructions such as "then multiply it all".
export function parseExpression(transcript: string): Token[] | undefined {
  const text = transcript.toLowerCase().trim()
    .replace(/^(?:what(?: is|['’]s)|calculate|work out|how much is)\s+/, "")
    .replace(/[.?!]+$/, "").replace(/,\s+/g, " ")
    .replace(/(?<=[a-z])[-‐‑](?=[a-z])/g, " ")
    .replace(/\b(?:open|left) (?:bracket|parenthesis)\b/g, "(")
    .replace(/\b(?:close|right) (?:bracket|parenthesis)\b/g, ")")
    .replace(/\bplus\b/g, "+").replace(/\bminus\b|-/g, "−")
    .replace(/\b(?:times|multiplied|multiply)(?: by)?\b|\bx\b|(?<=\d)x(?=\d)|\*/g, "×")
    .replace(/\bdivide(?:d)? by\b|\//g, "÷").replace(/\s+/g, " ");
  const tokens: Token[] = [];
  let operators = 0;
  for (const part of text.split(/([+−×÷()])/)) {
    const word = part.trim();
    if (!word) continue;
    if (word === "+" || word === "−" || word === "×" || word === "÷") {
      tokens.push(word);
      operators++;
    } else if (word === "(" || word === ")") tokens.push(word);
    else {
      const value = spokenNumber(word);
      if (value === undefined || !Number.isFinite(value)) return;
      tokens.push(value);
    }
  }
  // Single-operation questions already use the conversational calculator.
  if (operators >= 2 && tokens.length <= 63) return tokens;
}

export function asksAboutOrder(text: string) {
  return /\b(?:order(?:ing)?|precedence|bodmas|pemdas|which (?:comes|goes) first|what did i say|was that (?:right|correct))\b/i.test(text)
    && !/\d|\b(?:plus|minus|times|multiplied|divided|alphabetical|pizza|food|delivery)\b/i.test(text);
}
