import { readFile } from "node:fs/promises";

import {
  briefFromProfile,
  ProfileSchema,
  type HomeRanked,
  type HuntBrief,
  type Profile,
} from "@tokyo/shared";
import { coverageLine, hunt, HuntBriefSchema, type CatalogRows } from "@tokyo/shared/server";

import { flagValue, runIfMain } from "./cli.js";
import { withLocalPool } from "./db.js";
import { prepareQueue } from "./queue.js";
import { createRanker } from "./rank.js";
import { readHomePhotos } from "./understand/house-style.js";

const FIRST_LIST = 20;
const TRIPS_A_WEEK = 5;

function profileFromBrief(brief: HuntBrief): Profile {
  const { party, budgetYen } = brief;
  const shares = party.moneyIs === "each" ? party.people : 1;
  return ProfileSchema.parse({
    anchors: brief.anchors.map(({ person, to, maxMinutes }, i) => ({
      id: `anchor-${i + 1}`,
      label: to.label,
      stationId: to.stationGroupId,
      point: to.point,
      tripsPerWeek: TRIPS_A_WEEK,
      person,
      cap: maxMinutes === null ? undefined : { value: maxMinutes, firm: true },
    })),
    budget: budgetYen === null ? undefined : { value: budgetYen / shares, firm: true },
    home: {
      types: brief.kinds,
      layouts: brief.layouts,
      stayMonths: brief.stayMonths ?? undefined,
      moveInBy: brief.moveInBy ?? undefined,
      places: brief.places,
      wishes: brief.wishes,
      openWishes: brief.openWishes,
      moveInBudget: brief.moveInYen ? { value: brief.moveInYen / shares, firm: true } : undefined,
      party,
    },
  });
}

async function readAsked(file: string): Promise<{ brief: HuntBrief; profile: Profile }> {
  const json: unknown = JSON.parse(await readFile(file, "utf8"));
  if (typeof json === "object" && json !== null && "kinds" in json) {
    const brief = HuntBriefSchema.parse(json);
    return { brief, profile: profileFromBrief(brief) };
  }
  const profile = ProfileSchema.parse(json);
  return { brief: briefFromProfile(profile), profile };
}

const yen = (amount: number): string => `¥${Math.round(amount).toLocaleString("en")}`;

function line(home: HomeRanked, rows: CatalogRows): string {
  const house = rows.houses.find((row) => row.houseId === home.houseId);
  const room = rows.rooms.find((row) => row.roomId === home.roomId);
  const size = room?.sizeSqm ? `${room.sizeSqm} m²` : null;
  const opens = home.opensOn ? `opens ${home.opensOn}` : null;
  const unknown = home.unknown.length > 0 ? `not stated: ${home.unknown.join(", ")}` : null;
  const parts = [house?.nameJa || house?.homeType, room?.label, room?.layout, size, opens, unknown];
  const cost = `${yen(home.stay.monthlyYen)} a month`;
  return `${home.rank}. ${parts.filter(Boolean).join(" · ")} · ${cost}\n   ${house?.url ?? ""}`;
}

async function main(): Promise<void> {
  const file = flagValue("--brief");
  if (!file) throw new Error("Usage: pnpm hunt --brief <file.json>");
  const { brief, profile } = await readAsked(file);
  await withLocalPool(async (pool) => {
    // Saving a home that opened adds a job in the same transaction.
    await prepareQueue(pool);
    const found = await hunt(pool, brief, createRanker(pool, profile), {
      readPhotos: (roomIds) => readHomePhotos(pool, roomIds),
      onProgress: ({ sourceId, pagesRead, pagesLeft, rooms }) =>
        console.log(`Reading ${sourceId}: ${pagesRead} pages, ${pagesLeft} left, ${rooms} rooms`),
    });
    const { plan, ranking, rows, coverage, links } = found;
    for (const place of plan.unplaced) console.log(`Not covered by our station times: ${place}`);
    if (brief.style.length > 0) console.log("Style words are not used by this command yet.");
    console.log(`\nWards: ${plan.brief.wards.join(", ") || "none within everyone's limit"}`);
    if (ranking.problem) console.log(ranking.problem);
    console.log("\nPicks");
    for (const home of ranking.picks) console.log(line(home, rows));
    console.log(`\nFirst ${FIRST_LIST}`);
    for (const home of ranking.list.slice(0, FIRST_LIST)) console.log(line(home, rows));
    console.log(
      `\n${coverageLine(
        coverage,
        links.map((link) => link.name),
      )}`,
    );
    for (const { name, urls } of links) console.log(`Open ${name} yourself: ${urls.join(" ")}`);
    for (const look of found.looks) {
      if (look.stopped)
        console.log(`${look.sourceId} stopped: ${look.stopped}. ${look.detail ?? ""}`);
    }
  });
}

runIfMain(import.meta.url, main);
