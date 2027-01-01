// pnpm eval:extract [--file rows.json]
// Stored rooms against rows a person read off the site, field by field. Reads the database only.
//
// Each file in data/private/extract holds one source, ideally 50 rooms:
//   { "source": "oakhouse", "rooms": [{ "house": "https://…", "room": "201", "rent_yen": 61000,
//     "common_yen": 16000, "deposit_yen": 0, "agency_yen": null, "size_sqm": 9.5,
//     "status": "open", "available_from": "2027-02-01" }] }
// 0 means the page says there is none, null that it doesn't say. A field left out isn't judged.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { FEE_KEYS, type Fees, roomNumberKey } from "@tokyo/shared";
import { pageKey } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { requireDatabaseUrl, runIfMain } from "../../lib/cli.js";
import { withPool } from "../../lib/db.js";
import { privatePath } from "../repo.js";

const WANTED_ROOMS = 50;
const MONEY = ["rent_yen", ...FEE_KEYS.map((key) => `${key}_yen` as const)] as const;
const OTHER = ["size_sqm", "layout", "floor", "status", "available_from", "built_year"] as const;
const FIELDS = [...MONEY, ...OTHER] as const;
type Field = (typeof FIELDS)[number];
type Value = string | number | null;

interface HandRow extends Partial<Record<Field, Value>> {
  house: string;
  room: string;
}
interface HandFile {
  source: string;
  rooms: HandRow[];
}

const isField = (name: string): name is Field => FIELDS.some((field) => field === name);

function handFile(path: string): HandFile {
  const { source, rooms } = JSON.parse(readFileSync(path, "utf8")) as Partial<HandFile>;
  if (!source || !Array.isArray(rooms) || rooms.length === 0) {
    throw new Error(`${path} needs a source and its rooms`);
  }
  rooms.forEach(({ house, room, ...fields }, i) => {
    if (!URL.canParse(house) || typeof room !== "string" || room === "") {
      throw new Error(`Room ${i + 1} of ${path} needs its house's address and its own number`);
    }
    // A misspelt field would otherwise count as not judged.
    const unknown = Object.keys(fields).filter((name) => !isField(name));
    if (unknown.length > 0) throw new Error(`Room ${i + 1} of ${path}: unknown ${unknown.join()}`);
  });
  return { source, rooms };
}

interface StoredRoom extends Record<(typeof OTHER)[number], Value> {
  house: string;
  label: string | null;
  rent_yen: number | null;
  fees: Fees;
}

const keyOf = (houseKey: string, label: string | null): string =>
  `${houseKey} ${roomNumberKey(label) ?? label ?? ""}`;

// Two rooms with one name can't be told apart, so neither is compared.
async function storedRooms(
  pool: Pool,
  sourceId: string,
): Promise<Map<string, StoredRoom | "twice">> {
  const { rows } = await pool.query<StoredRoom>(
    `SELECT h.source_key AS house, r.label, r.rent_yen, r.fees, r.size_sqm, r.layout, r.floor,
       r.status, r.available_from::text, h.year_built AS built_year
     FROM public.rooms r JOIN public.houses h USING (house_id) WHERE h.source_id = $1`,
    [sourceId],
  );
  const rooms = new Map<string, StoredRoom | "twice">();
  for (const row of rows) {
    const key = keyOf(row.house, row.label);
    rooms.set(key, rooms.has(key) ? "twice" : row);
  }
  return rooms;
}

function storedValue(room: StoredRoom, field: Field): Value {
  const feeKey = FEE_KEYS.find((key) => `${key}_yen` === field);
  if (!feeKey) return room[field as "rent_yen" | (typeof OTHER)[number]];
  const fee = room.fees[feeKey];
  if (fee.state === "known") return fee.yen;
  return fee.state === "zero" ? 0 : null;
}

interface Marks {
  right: number;
  wrong: number;
  // The page says it, and nothing was stored.
  notRead: number;
}

function compare(
  { source, rooms }: HandFile,
  stored: ReadonlyMap<string, StoredRoom | "twice">,
): { marks: Map<Field, Marks>; notes: string[]; absent: number } {
  const marks = new Map<Field, Marks>();
  const notes: string[] = [];
  let absent = 0;
  for (const hand of rooms) {
    const name = `${source} ${new URL(hand.house).pathname} ${hand.room}`;
    const room = stored.get(keyOf(pageKey(hand.house), hand.room));
    if (!room || room === "twice") {
      absent += 1;
      notes.push(`${name}: ${room ? "stored more than once" : "not stored"}`);
      continue;
    }
    for (const field of FIELDS) {
      const wanted = hand[field];
      if (wanted === undefined) continue;
      const got = storedValue(room, field);
      const mark = marks.get(field) ?? { right: 0, wrong: 0, notRead: 0 };
      marks.set(field, mark);
      if (got === wanted) {
        mark.right += 1;
        continue;
      }
      if (got === null) mark.notRead += 1;
      else mark.wrong += 1;
      notes.push(`${name}: ${field} is ${String(got)}, the page says ${String(wanted)}`);
    }
  }
  return { marks, notes, absent };
}

function handFiles(file: string | undefined): HandFile[] {
  const dir = privatePath("extract");
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")) : [];
  const paths = file ? [file] : names.sort().map((name) => join(dir, name));
  if (paths.length === 0) console.log(`No hand-checked rows in ${dir}`);
  return paths.map(handFile);
}

async function main(): Promise<void> {
  requireDatabaseUrl("pnpm eval:extract");
  const { values } = parseArgs({ options: { file: { type: "string" } } });
  const files = handFiles(values.file);
  await withPool(async (pool) => {
    for (const file of files) {
      const { marks, notes, absent } = compare(file, await storedRooms(pool, file.source));
      console.log(`\n${file.source}: ${file.rooms.length} rooms checked by hand`);
      if (file.rooms.length < WANTED_ROOMS) {
        console.log(`Fewer than the ${WANTED_ROOMS} the plan asks for`);
      }
      console.table(Object.fromEntries(marks));
      for (const note of notes) console.log(note);
      const badMoney = MONEY.reduce((sum, field) => {
        const mark = marks.get(field);
        return sum + (mark ? mark.wrong + mark.notRead : 0);
      }, 0);
      const passes = badMoney === 0 && absent === 0;
      console.log(
        passes
          ? "Every money field is right"
          : `Fails: ${badMoney} money fields not right, ${absent} rooms not found`,
      );
      if (!passes) process.exitCode = 1;
    }
  });
}

runIfMain(import.meta.url, main);
