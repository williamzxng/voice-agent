// Resolve only short scale corrections to a single, immediately preceding
// calculation. Leave full questions and changes of operation to the voice model.
export type Calculation = {
  operation: "add" | "subtract" | "multiply" | "divide";
  a: number;
  b: number;
};

export function readCalculation(raw: string): Calculation | undefined {
  try {
    const { operation, a, b } = JSON.parse(raw);
    if (["add", "subtract", "multiply", "divide"].includes(operation) &&
        Number.isFinite(a) && Number.isFinite(b)) return { operation, a, b };
  } catch { /* Invalid tool input is rejected by the server. */ }
}

const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const scales = new Map([
  ["hundred", 100], ["k", 1000], ["grand", 1000], ["thousand", 1000],
  ["million", 1e6], ["billion", 1e9],
]);

function amount(text: string) {
  if (/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return Number(text.replaceAll(",", ""));
  const [first, second, extra] = text.split(" ");
  if (extra) return;
  if (!second && small.includes(first)) return small.indexOf(first);
  const units = second ? small.indexOf(second) : 0;
  if (tens.includes(first) && units >= 0 && units < 10) return (tens.indexOf(first) + 2) * 10 + units;
}

export function spokenNumber(text: string) {
  const match = text.match(/^(.+?)(?:\s*(k|hundred|thousand|grand|million|billion))?$/);
  if (!match) return;
  const n = match[1] === "a" && match[2] ? 1 : amount(match[1]);
  if (n === undefined || !Number.isFinite(n)) return;
  return n * (scales.get(match[2]) ?? 1);
}

export function scaleCorrection(previous: Calculation, transcript: string): Calculation | "ambiguous" | undefined {
  const text = transcript.toLowerCase().trim()
    .replace(/^(?:(?:no|sorry|actually|i meant|i said)[, ]+)+/, "")
    .replace(/(?<=[a-z])-(?=[a-z])/g, " ").replace(/\s+/g, " ").replace(/[.!]+$/, "");
  const value = spokenNumber(text);
  if (value === undefined) return;
  if (!Number.isSafeInteger(value) || value === previous.a || value === previous.b) return;

  // "Twenty-five thousand" or "25,000" after "25 times four" singles
  // out 25. After "25 times 25" the speaker needs to identify the operand.
  const candidates = (["a", "b"] as const).filter(key => {
    const old = previous[key];
    return [1e3, 1e6, 1e9].some(scale => value / scale === old || old / scale === value);
  });
  if (candidates.length > 1) return "ambiguous";
  if (candidates.length === 1) return { ...previous, [candidates[0]]: value };
}
