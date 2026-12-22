// Identical phrases across three requested accents. Only the rendering changes.
export const phrases = [
  "The blue bicycle is parked beside the garden gate.",
  "Could you check the weather in Sydney tomorrow morning?",
];
export const speakers = [
  ["Australian English", "marin"],
  ["British English", "cedar"],
  ["American English", "sage"],
] as const;

export const turns = [
  ["memory", "Remember the word mango. Say only okay."],
  ["multiply", "Use the calculator. What is seventeen times twenty three? Just the number."],
  ["fact", "What is the capital of France? One word."],
  ["divide", "Use the calculator to divide eighty four by seven. Just the number."],
  ["decline", "Check the current weather in London, England."],
  ["story", "Count slowly from one to thirty out loud."],
  ["interrupt", "Stop counting. Say only purple."],
  ["add", "Use the calculator to add thirty seven and forty five. Just the number."],
  ["weather", "Check the current temperature in Sydney, Australia."],
  ["subtract", "Use the calculator to subtract nineteen from fifty. Just the number."],
  ["noise", "What colour is a ripe banana? One word."],
  ["recall", "What word did I ask you to remember at the start? One word."],
] as const;

// Keep the correction short so the model must recover the other operand.
export const numberTurns = [
  ["base", "What is twenty five times four?"],
  ["thousand", "Twenty five thousand."],
  ["clarify", "I meant twenty five thousand instead of twenty five. Multiply it by four."],
  ["shorthand", "What's twenty five K divided by five?"],
  ["replace", "Actually, divide by ten instead."],
  ["million", "What is one point five million minus twenty five thousand?"],
] as const;

export const orderTurns = [
  ["prior", "What's twenty-five thousand plus ten?"],
  ["compound", "Forty-five thousand plus ten plus five plus a thousand times by ten."],
  ["ordering", "Can you tell me about ordering, if that's correct? Was that what I said before?"],
] as const;

export const currencyTurns = [
  ["ambiguousDollars", "Convert a hundred dollars to Japanese yen."],
  ["aussie", "I meant Australian dollars."],
  ["largeAmount", "Convert twenty five thousand Australian dollars to US dollars."],
  ["newTarget", "And the same Australian amount in euros?"],
] as const;
