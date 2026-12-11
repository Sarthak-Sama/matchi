import { describe, expect, it } from "vitest";

import { parseCsv, toCsv } from "./csv.js";

describe("csv", () => {
  it("quotes cells that hold a comma, a quote or a newline, and reads them back", () => {
    const text = toCsv("name,note", [
      ["a,b", 'say "hi"'],
      ["plain", 3],
    ]);
    expect(text).toBe('name,note\n"a,b","say ""hi"""\nplain,3\n');
    expect(parseCsv(text)).toEqual([
      ["name", "note"],
      ["a,b", 'say "hi"'],
      ["plain", "3"],
    ]);
  });

  it("ignores a byte order mark at the start", () => {
    expect(parseCsv("﻿ward,name\n13113,初台\n")[0]).toEqual(["ward", "name"]);
  });
});
