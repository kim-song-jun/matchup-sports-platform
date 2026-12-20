const SURROGATE_PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
const PRESENTATION_SEQUENCE = /[^\uFE0F\uFE0E][\uFE0F\uFE0E]/g;

/** Length as the API's class-validator MaxLength counts it. */
export function serverTextLength(value: string): number {
  return value.length - (value.match(SURROGATE_PAIR)?.length ?? 0) - (value.match(PRESENTATION_SEQUENCE)?.length ?? 0);
}
