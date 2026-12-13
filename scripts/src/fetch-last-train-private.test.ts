import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { lastDeparture } from "./last-train/common.js";
import { parseKeioLines, parseKeioStationIds, parseKeioTimes } from "./last-train/keio.js";
import { parseOdakyuLinks, parseOdakyuPage } from "./last-train/odakyu.js";
import { parseSeibuStationTable, parseSeibuTimes } from "./last-train/seibu.js";
import { parseTokyuPdfLinks, tokyuLastFromOcr } from "./last-train/tokyu.js";

const fixture = (name: string): string =>
  readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/last-train", name),
    "utf8",
  );

describe("Keio (NAVITIME JSON)", () => {
  it("reads the station ids of the list page and the lines of a station", () => {
    const html = `<a href="https://transfer-train.navitime.biz/keio/directions/timetable?station=4254&line=1&direction=1">
      <a href="https://transfer-train.navitime.biz/keio/directions/timetable?station=4254&line=2&direction=1">
      <a href="https://transfer-train.navitime.biz/keio/directions/timetable?station=3605&line=2&direction=1">`;
    expect(parseKeioStationIds(html)).toEqual(["4254", "3605"]);
    const info = parseKeioLines(fixture("keio-lines.json"));
    expect(info.stationJa).toBe("新宿");
    expect(info.lines.map((l) => l.lineJa)).toEqual(["京王線", "京王新線", "都営新宿線"]);
  });

  it("takes the latest weekday departure, including through trains", () => {
    const times = parseKeioTimes(fixture("keio-timetable.json"));
    expect(times.length).toBeGreaterThan(5);
    expect(lastDeparture(times)).toBe("00:18");
    const mixed = JSON.stringify({
      timetables: [
        { target: "holiday", operations: [{ minutes: [{ time: "2026-12-06T00:40:00+09:00" }] }] },
        {
          target: "weekday",
          operations: [
            {
              minutes: [
                { time: "2026-12-07T23:58:00+09:00", is_departure: true },
                { time: "2026-12-08T00:30:00+09:00", is_departure: false },
              ],
            },
          ],
        },
      ],
    });
    expect(parseKeioTimes(mixed)).toEqual(["23:58", "00:30"]);
  });
});

describe("Odakyu (NAVITIME HTML)", () => {
  it("lists one link per station and line", () => {
    const html = `<a href="/station/shinjuku/timetable/down/?startId=00004254&linkId=00000686&direction=down&nodeType=train&initDispWeekdayTab=">
      <a href="/station/shinjuku/timetable/up/?startId=00004254&linkId=00000686&direction=up">`;
    expect(parseOdakyuLinks(html)).toEqual([{ startId: "00004254", linkId: "00000686" }]);
  });

  it("reads the weekday hour blocks only, with 0時 after 23時", () => {
    const page = parseOdakyuPage(fixture("odakyu-page.html"));
    expect(page.stationJa).toBe("下北沢");
    expect(page.directionJa).toBe("上り（新宿・千代田線方面）");
    expect(lastDeparture(page.times)).toBe("00:38");
    expect(page.times).not.toContain("00:50");
  });
});

describe("Seibu (ekitan)", () => {
  it("reads the station, line and direction table of the script", () => {
    const table = parseSeibuStationTable(fixture("seibu-time1-snippet.js"));
    expect(table).toContainEqual({
      code: "235-0",
      stationJa: "池袋",
      lineJa: "池袋線",
      directions: ["d1"],
    });
    expect(table.find((t) => t.stationJa === "井荻")?.directions).toEqual(["d1", "d2"]);
  });

  it("reads full-width minutes of the weekday table, not the weekend one", () => {
    const times = parseSeibuTimes(fixture("seibu-page.html"));
    expect(times).toContain("00:18");
    expect(lastDeparture(times)).toBe("00:18");
  });
});

describe("Tokyu (PDF list and OCR of the last rows)", () => {
  it("lists the station PDFs with line code and direction", () => {
    const links = parseTokyuPdfLinks(fixture("tokyu-list-nakameguro.html"));
    expect(links.map((l) => [l.stationJa, l.lineCode, l.directionJa])).toEqual([
      ["中目黒", "ty", "渋谷方面"],
      ["中目黒", "ty", "横浜 元町・中華街方面 新横浜方面"],
    ]);
  });

  it("takes the last minute of the hour 0 row when both readings agree", () => {
    expect(tokyuLastFromOcr(fixture("tokyu-ocr-nakameguro.json"))).toBe("00:27");
  });

  it("falls back to the 23 row only when hour 0 is truly empty, and refuses a disputed read", () => {
    const row = (a: number[], b: number[], ink: number) => ({
      readings: [
        { numbers: a, afterMarker: [] },
        { numbers: b, afterMarker: [] },
      ],
      ink,
    });
    const doc = (night: ReturnType<typeof row>) =>
      JSON.stringify({ rows: [row([40, 52], [40, 52], 900), night] });
    expect(tokyuLastFromOcr(doc(row([], [], 0)))).toBe("23:52");
    expect(tokyuLastFromOcr(doc(row([], [], 800)))).toBeNull();
    expect(tokyuLastFromOcr(doc(row([2, 27], [2, 21], 800)))).toBeNull();
    expect(tokyuLastFromOcr(JSON.stringify({ error: "layout" }))).toBeNull();
  });
});
