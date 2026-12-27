import { z } from "zod";

import { omit } from "../lib/omit.js";
import { removeEvidence, recommend, relax, compare, whyNot } from "./tool-engine.js";
import { HOME_TOOLS, isUnknownHome, relaxEither } from "./tool-homes.js";
import { lookup } from "./tool-lookup.js";
import { observe } from "./tool-observe.js";
import { setHomeProfile, setProfile } from "./tool-profile.js";
import { queryAreas } from "./tool-query-areas.js";
import { ToolFailure, fail } from "./tool-types.js";
import type { ToolContext, ToolDef, ToolResult } from "./tool-types.js";

const TOOLS: ToolDef<z.ZodType>[] = [
  lookup,
  setProfile,
  observe,
  removeEvidence,
  recommend,
  whyNot,
  relax,
  compare,
  queryAreas,
];

// Two tools know more while home search is on; their names stay the same.
const TOOLS_WITH_HOMES: ToolDef<z.ZodType>[] = [
  ...TOOLS.map((tool) => {
    if (tool === setProfile) return setHomeProfile;
    return tool === relax ? relaxEither : tool;
  }),
  ...HOME_TOOLS,
];

export const MUTATING_TOOLS: ReadonlySet<string> = new Set([
  "set_profile",
  "observe",
  "remove_evidence",
  "observe_home",
  // It turns the conversation to homes.
  "search_homes",
]);

export interface AgentTools {
  specs: { name: string; description: string; parameters: Record<string, unknown> }[];
  run(name: string, rawArguments: string | unknown, ctx: ToolContext): Promise<ToolResult>;
}

const isUnknownAreaError = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "code" in err && err.code === "unknown_area";

function parseArguments(rawArguments: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof rawArguments !== "string") return { ok: true, value: rawArguments };
  try {
    return { ok: true, value: rawArguments.trim() === "" ? {} : JSON.parse(rawArguments) };
  } catch {
    return { ok: false };
  }
}

export function createAgentTools(
  options: { queryAreasEnabled?: boolean; homesEnabled?: boolean } = {},
): AgentTools {
  const tools = options.homesEnabled ? TOOLS_WITH_HOMES : TOOLS;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const offered =
    options.queryAreasEnabled === false ? tools.filter((t) => t !== queryAreas) : tools;
  const specs = offered.map((t) => {
    const schema = z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" });
    return { name: t.name, description: t.description, parameters: omit(schema, ["$schema"]) };
  });
  return {
    specs,
    async run(name, rawArguments, ctx) {
      const tool = byName.get(name);
      if (tool === undefined)
        return fail("unknown_tool", `No tool named "${name}".`, {
          tools: tools.map((t) => t.name),
        });
      const args = parseArguments(rawArguments);
      if (!args.ok) return fail("invalid_input", "Arguments are not valid JSON.");
      const parsed = tool.schema.safeParse(tool.tidy ? tool.tidy(args.value) : args.value);
      if (!parsed.success) {
        return fail(
          "invalid_input",
          "Input failed validation.",
          parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        );
      }
      try {
        return await tool.run(parsed.data, ctx);
      } catch (err) {
        if (err instanceof ToolFailure) return fail(err.code, err.message, err.details);
        const message = err instanceof Error ? err.message.slice(0, 300) : "The tool failed.";
        if (isUnknownAreaError(err)) return fail("unknown_area", message);
        if (isUnknownHome(err)) return fail("unknown_home", message);
        return fail("engine_error", message);
      }
    },
  };
}
