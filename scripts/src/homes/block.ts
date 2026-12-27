// pnpm homes:block <address> --reason "..." [--by "..."] [--room 101] [--allow-remote]
// pnpm homes:block --list
// pnpm homes:block --undo <address>
// Takes a home down on request, so that nothing stores it again.
import { blockedHomes, putBack, takeDown } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../lib/db.js";

const USAGE = 'Usage: pnpm homes:block <address> --reason "..." | --list | --undo <address>';

async function list(pool: Pool): Promise<void> {
  const rows = await blockedHomes(pool);
  for (const row of rows) {
    const room = row.roomKey === null ? "" : ` room ${row.roomKey}`;
    const day = row.createdAt.toISOString().slice(0, 10);
    console.log(`${day}  ${row.address}${room}\n  ${row.reason} (asked by ${row.askedBy})`);
  }
  if (rows.length === 0) console.log("Nothing is blocked.");
}

async function block(pool: Pool, argv: readonly string[]): Promise<void> {
  const [address = ""] = argv;
  const reason = parseFlagValue(argv, "--reason")?.trim();
  if (!/^https?:\/\//.test(address) || !reason) throw new Error(USAGE);
  const done = await takeDown(pool, {
    address,
    room: parseFlagValue(argv, "--room"),
    reason,
    askedBy: parseFlagValue(argv, "--by")?.trim() || "not said",
  });
  console.log(
    `Blocked. Removed ${done.houses} houses, ${done.rooms} rooms and ` +
      `${done.handedOver} handed-over homes.`,
  );
  if (done.alsoAt.length > 0) {
    console.log(
      `The same home is also stored from these, block them too:\n${done.alsoAt.join("\n")}`,
    );
  }
}

async function undo(pool: Pool, address: string): Promise<void> {
  const count = await putBack(pool, address);
  console.log(
    count === 0 ? "No block for that address." : "Unblocked. The next read stores it again.",
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (!argv.includes("--allow-remote")) {
    try {
      assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
    } catch (error) {
      throw new Error(
        `${(error as Error).message}. To change a hosted database, add --allow-remote.`,
        { cause: error },
      );
    }
  }
  await withPool(async (pool) => {
    const address = parseFlagValue(argv, "--undo");
    if (argv.includes("--list")) await list(pool);
    else if (address !== undefined) await undo(pool, address);
    else await block(pool, argv);
  });
}

runIfMain(import.meta.url, main, "message-only");
