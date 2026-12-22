// The audio model sometimes silently assumes USD. Check the final caption
// before a conversion, leaving ordinary non-currency questions alone.
const dollar = /\bdollars?\b|\bbucks?\b|\$/i;
const conversion = /\b(?:convert|exchange|currency|worth|converted)\b/i;
const otherCurrency = /\b(?:yen|euros?|pounds?|sterling|rupees?|yuan|renminbi|baht|pesos?|won|francs?|kroner?|lira|rupiah|dirhams?)\b/i;
const codes = new Set(Intl.supportedValuesOf("currency"));
const qualified = /\b(?:australian|aussie|american|u\.?s\.?a?\.?|canadian|singapore|singaporean|new zealand|kiwi|hong kong|taiwanese|fijian|jamaican|nz|au|hk|ca|sg)\s*(?:dollars?|bucks?|\$)/gi;

export function needsCurrencyCaption(text: string) {
  return dollar.test(text) || conversion.test(text);
}

export function needsDollarClarification(text: string) {
  if (!dollar.test(text)) return false;
  const hasCode = text.match(/\b[A-Z]{3}\b/g)?.some(code => codes.has(code));
  const hasPair = /\b(?:to|into|in|for)\b/i.test(text) &&
    (hasCode || otherCurrency.test(text) || (text.match(/dollars?|bucks?|\$/gi)?.length ?? 0) > 1);
  if (!conversion.test(text) && !hasPair) return false;

  // Strip qualified units before looking for a remaining bare "dollars".
  const remaining = text.replace(qualified, "").replace(/\b(?:AUD|USD|CAD|NZD|HKD|SGD)\s*\$/gi, "");
  return dollar.test(remaining);
}
