import type { Measure } from "../types";
import type { RawDict, RawExtension } from "./dictionary";

import { SavError } from "../limits";

/** The subset of the SPSS dictionary recovered from the type-7 extension records: the true text
 * encoding, the system-missing sentinel, the short→long variable-name map, the short→char-width map
 * for very-long strings, and the per-variable measurement level (positional, dictionary order). */
export type DictInfo = {
  characterCode?: number;
  encoding: string;
  longNames: Map<string, string>;
  measures: Measure[];
  sysmis: number;
  veryLong: Map<string, number>;
};

// Every extension payload we read here is ASCII/UTF-8 (charset names, `SHORT=LongName` tokens). The
// file's declared charset (subtype 20) is only READ as a name — never used to decode data yet.
const UTF8 = new TextDecoder("utf-8");

/** Wrap a record payload in an endian-aware DataView (the ints/floats use the file's byte order). */
function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Split `bytes` into `KEY=VALUE` tokens and hand each key/value to `apply`; empty/keyless skipped. */
function eachPair(tokens: string[], apply: (key: string, value: string) => void): void {
  for (const token of tokens) {
    const eq = token.indexOf("=");
    if (eq > 0) apply(token.slice(0, eq), token.slice(eq + 1));
  }
}

/** Subtype 13: tab-separated `SHORT=LongName` pairs. */
function parseLongNames(bytes: Uint8Array, out: Map<string, string>): void {
  eachPair(UTF8.decode(bytes).split("\t"), (key, value) => out.set(key, value));
}

/** Subtype 14: `SHORT=width` pairs delimited by NUL and/or tab. */
function parseVeryLong(bytes: Uint8Array, out: Map<string, number>): void {
  const tokens = UTF8.decode(bytes)
    .split("\0")
    .flatMap((chunk) => chunk.split("\t"));
  eachPair(tokens, (key, value) => out.set(key, Number(value)));
}

function measureName(code: number): Measure {
  if (code === 1) return "nominal";
  if (code === 2) return "ordinal";
  if (code === 3) return "scale";
  return "unknown";
}

/** Subtype 11: `count/3` × (measure, width, alignment) i32 triples — keep the measure of each. The
 * triples are one per REAL variable record (they skip type=-1 continuations but DO include very-long
 * string segment sub-vars), so positional indexing against `raw.variables` aligns — verified in
 * Task 9 against the longstring + wide fixtures; the value-label physical-index remap (reader.ts) is
 * NOT applied here. */
function parseMeasures(record: RawExtension, little: boolean): Measure[] {
  const view = viewOf(record.bytes);
  const measures: Measure[] = [];
  const triples = Math.floor(record.count / 3);
  for (let t = 0; t < triples; t++) {
    // A well-formed subtype-11 has size=4, so `bytes` holds 12 per triple; a hostile size<4 shrinks
    // `bytes` below the count-derived triple stride, so stop before getInt32 reads past the payload.
    if (t * 12 + 12 > record.bytes.length) break;
    measures.push(measureName(view.getInt32(t * 12, little)));
  }
  return measures;
}

function applyRecord(record: RawExtension, little: boolean, info: DictInfo): void {
  switch (record.subtype) {
    case 3: // machine integer info: the final i32 is the legacy character-code hint
      if (record.bytes.length >= 32) {
        info.characterCode = viewOf(record.bytes).getInt32(28, little);
      }
      break;
    case 20: // character encoding: the whole payload is the charset name
      info.encoding = UTF8.decode(record.bytes).trim();
      break;
    case 4: // machine floating-point info: sysmis, highest, lowest — keep sysmis
      // Reads a fresh DataView (not the bounds-checked Cursor), so guard the payload: a truncated
      // subtype-4 (< 8 bytes) would otherwise throw a raw RangeError past the SavError contract.
      if (record.bytes.length < 8)
        throw new SavError("subtype-4 record too short for its sysmis f64");
      info.sysmis = viewOf(record.bytes).getFloat64(0, little);
      break;
    case 13:
      parseLongNames(record.bytes, info.longNames);
      break;
    case 14:
      parseVeryLong(record.bytes, info.veryLong);
      break;
    case 11:
      info.measures = parseMeasures(record, little);
      break;
    default: // 17/18/21/22 and any unknown subtype: enrichments handled later, or unneeded
      break;
  }
}

/** Convert reliable machine-info character codes to WHATWG decoder labels. Code 2 is intentionally
 * absent: old SPSS wrote ASCII regardless of the real code page, including Japanese Windows-31J. */
function encodingForCharacterCode(code?: number): string | undefined {
  if (code === 65001) return "utf-8";
  if (code === 932) return "shift_jis";
  if (code === 28591) return "iso-8859-1";
  if (code !== undefined && code >= 1250 && code <= 1258) return `windows-${code}`;
  return undefined;
}

/** Interpret the captured type-7 extension records into a `DictInfo`, reading each record's ints and
 * floats with the file's byte order (`little`). Unhandled subtypes are ignored, never thrown. */
export function applyExtensions(raw: RawDict, little: boolean): DictInfo {
  const info: DictInfo = {
    encoding: "",
    longNames: new Map(),
    measures: [],
    sysmis: -Number.MAX_VALUE,
    veryLong: new Map(),
  };
  for (const record of raw.extensions) applyRecord(record, little, info);
  info.encoding ||= encodingForCharacterCode(info.characterCode) ?? "utf-8";
  return info;
}
