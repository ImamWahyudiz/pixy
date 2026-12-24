/**
 * JSON.parse turns every number into a float, so writing a file back changes values that were
 * never edited: 12345678901234567890 becomes 12345678901234567000 and 1.10 becomes 1.1.
 * These helpers keep the source text of such numbers. JSON.stringify writes them back verbatim.
 */
export interface RawNumber {
  readonly rawJSON: string;
}

// Available in every supported Node.js (22+) but not yet in the ES2022 lib typings.
const RawJson = JSON as unknown as {
  rawJSON(text: string): RawNumber;
  isRawJSON(value: unknown): value is RawNumber;
  parse(text: string, reviver: (key: string, value: unknown, context: { source?: string }) => unknown): unknown;
};

export const isRawNumber = (value: unknown): value is RawNumber => RawJson.isRawJSON(value);

/** Returns a plain number when it prints back identically, otherwise a raw number. */
export function rawNumber(source: string): number | RawNumber {
  const num = Number(source);
  return String(num) === source ? num : RawJson.rawJSON(source);
}

export function parseJsonLossless(text: string): unknown {
  return RawJson.parse(text, (_key, value, context) =>
    typeof value === 'number' && context.source !== undefined ? rawNumber(context.source) : value
  );
}
