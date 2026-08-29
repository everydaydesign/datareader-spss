import { describe, expect, test } from "bun:test";

import { readSav } from "../src/index.ts";

function i32(n: number): number[] {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setInt32(0, n, true);
  return [...new Uint8Array(buffer)];
}

function f64(n: number): number[] {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setFloat64(0, n, true);
  return [...new Uint8Array(buffer)];
}

function header(): number[] {
  const buffer = new ArrayBuffer(176);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes.set(new TextEncoder().encode("$FL2"), 0);
  view.setInt32(64, 2, true);
  view.setInt32(68, 1, true);
  view.setInt32(72, 0, true);
  view.setInt32(80, 1, true);
  view.setFloat64(84, 100, true);
  return [...bytes];
}

function variable(label: number[]): number[] {
  const padding = (4 - (label.length % 4)) % 4;
  return [
    ...i32(2), ...i32(0), ...i32(1), ...i32(0), ...i32(0), ...i32(0),
    ...new TextEncoder().encode("BRAND   "), ...i32(label.length), ...label,
    ...new Array(padding).fill(0),
  ];
}

function valueLabels(label: number[]): number[] {
  const padding = (8 - ((1 + label.length) % 8)) % 8;
  return [
    ...i32(3), ...i32(1), ...f64(1), label.length, ...label,
    ...new Array(padding).fill(0), ...i32(4), ...i32(1), ...i32(1),
  ];
}

function extension(subtype: number, payload: number[]): number[] {
  return [...i32(7), ...i32(subtype), ...i32(subtype === 3 ? 4 : 1),
    ...i32(subtype === 3 ? payload.length / 4 : payload.length), ...payload];
}

function machineInfo(characterCode: number): number[] {
  return extension(3, [
    ...i32(11), ...i32(0), ...i32(0), ...i32(2),
    ...i32(1), ...i32(1), ...i32(2), ...i32(characterCode),
  ]);
}

function sav(label: number[], characterCode: number, declaredEncoding?: string): ArrayBuffer {
  const parts = [header(), variable(label), valueLabels(label), machineInfo(characterCode)];
  if (declaredEncoding) {
    parts.push(extension(20, [...new TextEncoder().encode(declaredEncoding)]));
  }
  parts.push([...i32(999), ...i32(0)], f64(1));
  return new Uint8Array(parts.flat()).buffer;
}

const SHIFT_JIS_BRAND = [0x83, 0x75, 0x83, 0x89, 0x83, 0x93, 0x83, 0x68];
const UTF8_BRAND = [...new TextEncoder().encode("ブランド")];

describe("legacy SPSS encoding override", () => {
  test("decodes variable and value labels only after the override is resolved", async () => {
    const parsed = await readSav(sav(SHIFT_JIS_BRAND, 2), { encoding: "shift_jis" });
    const variable = parsed.sheets[0]!.variables[0]!;
    expect(parsed.encoding).toBe("shift_jis");
    expect(variable.label).toBe("ブランド");
    expect(variable.valueLabels).toEqual([{ label: "ブランド", value: 1 }]);
    expect(parsed.sheets[0]!.rows).toEqual([[1]]);
  });

  test("keeps the existing utf-8 fallback when legacy code 2 has no override", async () => {
    const parsed = await readSav(sav(SHIFT_JIS_BRAND, 2));
    expect(parsed.encoding).toBe("utf-8");
    expect(parsed.sheets[0]!.variables[0]!.label).not.toBe("ブランド");
  });

  test("keeps modern subtype-20 UTF-8 behavior unchanged", async () => {
    const parsed = await readSav(sav(UTF8_BRAND, 65001, "UTF-8"));
    expect(parsed.encoding).toBe("UTF-8");
    expect(parsed.sheets[0]!.variables[0]!.label).toBe("ブランド");
  });

  test("an explicit override takes precedence over subtype 20", async () => {
    const parsed = await readSav(sav(SHIFT_JIS_BRAND, 65001, "UTF-8"), {
      encoding: "shift_jis",
    });
    expect(parsed.sheets[0]!.variables[0]!.label).toBe("ブランド");
  });
});
