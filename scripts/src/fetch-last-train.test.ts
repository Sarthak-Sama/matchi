import { describe, expect, it } from "vitest";

import { parseJrListLinks, parseJrTimetableTimes, odptRows } from "./fetch-last-train.js";
import { lastDeparture } from "./last-train/common.js";

describe("lastDeparture", () => {
  it("treats 00:00 to 03:59 as after midnight, so 00:31 is later than 23:58", () => {
    expect(lastDeparture(["23:58", "00:31", "05:02"])).toBe("00:31");
    expect(lastDeparture(["nonsense"])).toBeNull();
  });
});

describe("JR East pages", () => {
  it("reads the weekday link of each line and direction, carrying the line name over rowspans", () => {
    const html = `<table>
      <tr><th>山手線</th><td>池袋方面</td><td class="weekday"><a href="../2612/timetable/tt0866/0866100.html">平日</a></td><td class="holiday"><a href="../2612/timetable/tt0866/0866101.html">休日</a></td>
        <td class="weekday"><a href="../2612/timetable-v/630d1.html">平日</a></td></tr>
      <tr><td>品川方面</td><td class="weekday"><a href="../2612/timetable/tt0866/0866110.html">平日</a></td></tr></table>`;
    expect(parseJrListLinks(html)).toEqual([
      { line: "山手線", direction: "池袋方面", href: "../2612/timetable/tt0866/0866100.html" },
      { line: "山手線", direction: "品川方面", href: "../2612/timetable/tt0866/0866110.html" },
    ]);
  });

  it("reads hour and minute cells into times", () => {
    const html = `<tr id="time_23"><td>23時</td><td><span class="minute">50</span><span class="minute">58</span></td></tr>
      <tr id="time_0"><td>0時</td><td><span class="minute">12</span></td></tr>`;
    expect(parseJrTimetableTimes(html)).toEqual(["23:50", "23:58", "00:12"]);
    expect(lastDeparture(parseJrTimetableTimes(html))).toBe("00:12");
  });
});

describe("odptRows", () => {
  it.each([
    { operatorJa: "東京都", railway: "Toei.Oedo", station: "代々木", line: "都営大江戸線" },
    { operatorJa: "東京地下鉄", railway: "TokyoMetro.Ginza", station: "渋谷", line: "銀座線" },
  ])(
    "keeps weekday timetables only and names the operator, station and line ($operatorJa)",
    ({ operatorJa, railway, station, line }) => {
      const stationId = `odpt.Station:${railway}.X`;
      const tt = (calendar: string, times: string[]) => ({
        "odpt:railway": `odpt.Railway:${railway}`,
        "odpt:station": stationId,
        "odpt:calendar": calendar,
        "odpt:railDirection": "odpt.RailDirection:InnerLoop",
        "odpt:stationTimetableObject": times.map((t) => ({ "odpt:departureTime": t })),
      });
      const rows = odptRows(
        operatorJa,
        [
          tt("odpt.Calendar:Weekday", ["23:40", "00:31"]),
          tt("odpt.Calendar:SaturdayHoliday", ["00:50"]),
        ],
        [{ "owl:sameAs": stationId, "odpt:stationTitle": { ja: station } }],
        [{ "owl:sameAs": `odpt.Railway:${railway}`, "odpt:railwayTitle": { ja: line } }],
        [
          {
            "owl:sameAs": "odpt.RailDirection:InnerLoop",
            "odpt:railDirectionTitle": { ja: "内回り" },
          },
        ],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        operatorJa,
        stationJa: station,
        lineJa: line,
        directionJa: "内回り",
        lastDeparture: "00:31",
        sourceUrl: `https://api.odpt.org/api/v4/odpt:StationTimetable?odpt:station=${stationId}`,
      });
    },
  );
});
