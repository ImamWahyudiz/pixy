/**
 * JSON.parse turns every number into a float, so writing a file back changes values that were
 * never edited: 12345678901234567890 becomes 12345678901234567000 and 1.10 becomes 1.1.
 * These helpers keep the source text of such numbers. JSON.stringify writes them back verbatim.
 */
export interface RawNumber {
  readonly rawJSON: string;
}

// Not yet in the ES2022 lib typings. Every supported Node.js (22+) has it, but some browsers do
// not; there, large integers fall back to floats.
const RawJson = JSON as unknown as {
  rawJSON(text: string): RawNumber;
  isRawJSON(value: unknown): value is RawNumber;
  parse(text: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown): unknown;
};

const supportsRaw = typeof RawJson.rawJSON === 'function';

export const isRawNumber = (value: unknown): value is RawNumber => supportsRaw && RawJson.isRawJSON(value);

/** Returns a plain number when it prints back identically, otherwise a raw number. */
export function rawNumber(source: string): number | RawNumber {
  const num = Number(source);
  return String(num) === source || !supportsRaw ? num : RawJson.rawJSON(source);
}

/** Like rawNumber, but only for integers a float cannot hold. 1.10 becomes the number 1.1. */
export function exactInteger(source: string): number | RawNumber {
  const num = Number(source);
  return supportsRaw && /^-?\d+$/.test(source) && !Number.isSafeInteger(num) ? RawJson.rawJSON(source) : num;
}

export type NumberMode = 'plain' | 'exact-integers' | 'verbatim';

/**
 * JSON.parse that also accepts what editors allow in config files such as tsconfig.json: comments
 * and trailing commas. The error for text that is not JSON either way is the one for plain JSON.
 */
export function parseJsonText(text: string, numbers: NumberMode = 'plain'): { value: unknown; hasComments: boolean } {
  const parse = (source: string): unknown => {
    if (numbers === 'plain') return JSON.parse(source);
    const read = numbers === 'verbatim' ? rawNumber : exactInteger;
    return RawJson.parse(source, (_key, value, context) =>
      typeof value === 'number' && context?.source !== undefined ? read(context.source) : value
    );
  };
  try {
    return { value: parse(text), hasComments: false };
  } catch (err) {
    const { json, hasComments } = stripJsonComments(text);
    try {
      return { value: parse(json), hasComments };
    } catch {
      throw err;
    }
  }
}

/** Blanks out comments and trailing commas with spaces, so positions stay the same. */
function stripJsonComments(text: string): { json: string; hasComments: boolean } {
  let hasComments = false;
  const blank = (s: string) => s.replace(/[^\r\n]/g, ' ');
  const tokens = /"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
  const withoutComments = text.replace(tokens, (token) => {
    if (token[0] === '"') return token;
    hasComments = true;
    return blank(token);
  });
  const json = withoutComments.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (token) => (token === ',' ? ' ' : token));
  return { json, hasComments };
}
