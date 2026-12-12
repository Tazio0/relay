// A small strict JSON parser that remembers where every value starts, so validation errors
// can say "line 12, column 7" instead of "invalid input". It never evaluates anything.

export type Position = { line: number; column: number };
export type JsonError = { message: string; line: number; column: number };

export type JsonParse =
  | { ok: true; value: unknown; positions: Map<string, Position> }
  | { ok: false; error: JsonError };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 16;

/** JSON Pointer path segment escaping (RFC 6901). */
const esc = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');

class ParseFailure extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(message);
    this.offset = offset;
  }
}

export function parseJson(text: string): JsonParse {
  let i = 0;
  const positions = new Map<string, Position>();
  // Line starts for offset -> line/column conversion.
  const lineStarts: number[] = [0];
  for (let k = 0; k < text.length; k++) if (text.charCodeAt(k) === 10) lineStarts.push(k + 1);
  const where = (offset: number): Position => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo]! + 1 };
  };
  const fail = (message: string, at = i): never => {
    throw new ParseFailure(message, at);
  };
  const ws = () => {
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };
  const describe = () => (i >= text.length ? 'end of file' : `"${text[i] === '\n' ? '\\n' : text[i]}"`);

  const string = (): string => {
    const start = i;
    i++; // opening quote
    let out = '';
    for (;;) {
      if (i >= text.length) fail('Unterminated string', start);
      const c = text[i]!;
      const code = c.charCodeAt(0);
      if (c === '"') {
        i++;
        return out;
      }
      if (code < 0x20) fail('Control characters must be escaped inside strings');
      if (c === '\\') {
        const n = text[i + 1];
        const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (n !== undefined && n in simple) {
          out += simple[n];
          i += 2;
        } else if (n === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid unicode escape', i);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else fail('Invalid escape sequence');
      } else {
        out += c;
        i++;
      }
    }
  };

  const value = (path: string, depth: number): unknown => {
    ws();
    positions.set(path, where(i));
    if (depth > MAX_DEPTH) fail(`Nesting is deeper than ${MAX_DEPTH} levels`);
    const c = text[i];
    if (c === '{') {
      i++;
      const obj: Record<string, unknown> = {};
      const seen = new Set<string>();
      ws();
      if (text[i] === '}') {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a property name but found ${describe()}`);
        const keyAt = i;
        const key = string();
        if (FORBIDDEN_KEYS.has(key)) fail(`The property name "${key}" is not allowed`, keyAt);
        if (seen.has(key)) fail(`Duplicate property "${key}"`, keyAt);
        seen.add(key);
        ws();
        if (text[i] !== ':') fail(`Expected ":" after "${key}" but found ${describe()}`);
        i++;
        const childPath = `${path}/${esc(key)}`;
        const v = value(childPath, depth + 1);
        // Remember where the key itself is, so "unknown property" can point at it.
        positions.set(`${childPath}#key`, where(keyAt));
        obj[key] = v;
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return obj;
        }
        fail(`Expected "," or "}" but found ${describe()}`);
      }
    }
    if (c === '[') {
      i++;
      const arr: unknown[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(`${path}/${arr.length}`, depth + 1));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        fail(`Expected "," or "]" but found ${describe()}`);
      }
    }
    if (c === '"') return string();
    const rest = text.slice(i, i + 5);
    if (rest.startsWith('true')) return (i += 4), true;
    if (rest.startsWith('false')) return (i += 5), false;
    if (rest.startsWith('null')) return (i += 4), null;
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 64));
    if (num) {
      i += num[0].length;
      const n = Number(num[0]);
      if (!Number.isFinite(n)) fail('Number is out of range', i - num[0].length);
      return n;
    }
    return fail(`Unexpected ${describe()}`);
  };

  try {
    if (text.charCodeAt(0) === 0xfeff) i = 1;
    const v = value('', 0);
    ws();
    if (i < text.length) fail(`Unexpected ${describe()} after the end of the JSON value`);
    return { ok: true, value: v, positions };
  } catch (e) {
    if (e instanceof ParseFailure) return { ok: false, error: { message: e.message, ...where(e.offset) } };
    throw e;
  }
}
