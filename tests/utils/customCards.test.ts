import { describe, it, expect } from "vitest";
import {
  isCustomCardId,
  newCustomCardId,
  validateCustomText,
  readCustomCards,
  parseCustomCards,
  writeCustomCard,
  clearCustomCards,
  removeCustomCardsBy,
  withoutCustomIds,
  withCustomTexts,
} from "~/utils/customCards";

describe("isCustomCardId", () => {
  it("accepts the custom prefix only", () => {
    expect(isCustomCardId("custom:abc")).toBe(true);
    expect(isCustomCardId("6f1c2d1e-8a0b-4c3d-9e2f-0123456789ab")).toBe(false);
    expect(isCustomCardId("blank:slot")).toBe(false);
    expect(isCustomCardId("")).toBe(false);
    expect(isCustomCardId(undefined)).toBe(false);
  });
});

describe("newCustomCardId", () => {
  it("returns a prefixed uuid and never repeats", () => {
    const a = newCustomCardId();
    expect(a).toMatch(/^custom:[0-9a-f-]{36}$/);
    expect(newCustomCardId()).not.toBe(a);
  });
});

describe("validateCustomText", () => {
  it("trims and strips control characters", () => {
    expect(validateCustomText("  hi \u0007 ")).toEqual({ ok: true, text: "hi" });
  });
  it("rejects empty and whitespace-only text", () => {
    expect(validateCustomText("").ok).toBe(false);
    expect(validateCustomText("   ").ok).toBe(false);
  });
  it("rejects markup but keeps a lone bracket", () => {
    expect(validateCustomText("<b>x").ok).toBe(false);
    expect(validateCustomText("I <3 you").ok).toBe(true);
  });
  it("limits text to 100 characters", () => {
    expect(validateCustomText("x".repeat(100)).ok).toBe(true);
    expect(validateCustomText("x".repeat(101)).ok).toBe(false);
  });
});

describe("readCustomCards", () => {
  it("skips malformed JSON, values without text, and unprefixed keys", () => {
    const map = new Map<string, any>([
      ["custom:ok", JSON.stringify({ text: "yes", authorId: "p1" })],
      ["custom:bad", "{not json"],
      ["custom:notext", JSON.stringify({ authorId: "p1" })],
      ["plain", JSON.stringify({ text: "no", authorId: "p1" })],
    ]);
    expect(readCustomCards(map as any)).toEqual({
      "custom:ok": { text: "yes", authorId: "p1" },
    });
  });
});

describe("parseCustomCards", () => {
  it("skips malformed values in a plain record", () => {
    expect(
      parseCustomCards({
        "custom:a": JSON.stringify({ text: "A", authorId: "p" }),
        "custom:b": 5,
        "custom:c": "oops",
      }),
    ).toEqual({ "custom:a": { text: "A", authorId: "p" } });
  });
});

describe("writeCustomCard", () => {
  it("round-trips through readCustomCards", () => {
    const map = new Map<string, any>();
    writeCustomCard(map as any, "custom:x", { text: "X", authorId: "p1" });
    expect(readCustomCards(map as any)).toEqual({
      "custom:x": { text: "X", authorId: "p1" },
    });
  });
});

describe("clearing", () => {
  const fill = () => {
    const map = new Map<string, any>();
    writeCustomCard(map as any, "custom:a", { text: "A", authorId: "p1" });
    writeCustomCard(map as any, "custom:b", { text: "B", authorId: "p2" });
    return map;
  };
  it("clearCustomCards empties the map", () => {
    const map = fill();
    clearCustomCards(map as any);
    expect(map.size).toBe(0);
  });
  it("removeCustomCardsBy removes only that author's entries", () => {
    const map = fill();
    removeCustomCardsBy(map as any, "p1");
    expect(Object.keys(readCustomCards(map as any))).toEqual(["custom:b"]);
  });
});

describe("withoutCustomIds", () => {
  it("drops custom ids", () => {
    expect(withoutCustomIds(["a", "custom:x", "b"])).toEqual(["a", "b"]);
  });
});

describe("withCustomTexts", () => {
  it("adds custom entries without mutating the input", () => {
    const base = { a: { text: "A", pack: "p" } };
    const out = withCustomTexts(base, { "custom:x": { text: "X", authorId: "p" } });
    expect(out.a?.text).toBe("A");
    expect(out["custom:x"]?.text).toBe("X");
    expect(out).not.toBe(base);
    expect(base).toEqual({ a: { text: "A", pack: "p" } });
  });
});
