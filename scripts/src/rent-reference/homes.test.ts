import { describe, expect, it } from "vitest";

import { csvLine, parseWardPage, referenceRows } from "./homes.js";

const PAGE = `<script>x</script><table><tr><th>間取り</th><th>家賃相場</th><th>該当物件</th></tr>
<tr><td>ワンルーム</td><td>14.94</td><td>万円</td></tr>
<tr><td>1K</td><td>13.91</td><td>万円</td></tr>
<tr><td>2K</td><td>21.39</td><td>万円</td></tr>
<tr><td>2DK</td><td>27.38</td><td>万円</td></tr>
<tr><td>3K</td><td>-</td></tr>
<tr><td>3LDK</td><td>46.75</td><td>万円</td></tr></table>※物件情報は常に更新されているため`;

describe("HOME'S 家賃相場 page", () => {
  it("reads the average rents in yen and skips layouts shown as '-'", () => {
    const table = parseWardPage(PAGE);
    expect(table.byLabel.get("1K")).toBe(139_100);
    expect(table.byLabel.has("3K")).toBe(false);
  });

  it("maps 2K and 2DK to their mean under the model's 2K_2DK layout", () => {
    const rows = referenceRows("13113", parseWardPage(PAGE), "https://example.test/");
    expect(rows.find((r) => r.layout === "2K_2DK")?.medianRentYen).toBe(243_850);
    expect(rows.find((r) => r.layout === "1R")?.medianRentYen).toBe(149_400);
    expect(csvLine(rows[0]!, "2026-12-05")).toMatch(
      /^13113,1R,149400,"LIFULL HOME'S .*",2026-12-05$/,
    );
  });

  it("refuses a page without the table", () => {
    expect(() => parseWardPage("<html></html>")).toThrow(/table not found/);
  });
});
