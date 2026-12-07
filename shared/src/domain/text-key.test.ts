import { describe, expect, it } from "vitest";

import { aliasKey, romanizedKey } from "./text-key.js";

describe("romanizedKey", () => {
  it.each([
    ["Shimokitazawa", "shimokitazawa"],
    ["Shimo-Kitazawa", "shimokitazawa"],
    ["shimo kitazawa", "shimokitazawa"],
    ["Ōimachi", "oimachi"],
    ["Jiyuugaoka", "jiyugaoka"],
    ["Kouenji", "koenji"],
    ["O'hara St.", "oharast"],
    ["下北沢", ""],
  ])("keys %s as %s", (name, key) => {
    expect(romanizedKey(name)).toBe(key);
  });
});

describe("aliasKey", () => {
  it("uses the romanized key for Latin text and the NFKC form for Japanese", () => {
    expect(aliasKey("Shimo-Kitazawa")).toBe("shimokitazawa");
    expect(aliasKey("下北　沢")).toBe("下北沢");
    expect(aliasKey("ＳＨＩＢＵＹＡ")).toBe("shibuya");
  });
});
