export interface RobotsRules {
  rules: { allow: boolean; pattern: string }[];
  crawlDelayMs: number;
}

interface Group {
  agents: string[];
  rules: RobotsRules["rules"];
  crawlDelayMs: number;
}

const MAX_ROBOTS_CHARS = 512 * 1024;
const UNRESERVED = /[A-Za-z0-9\-._~]/;

// One spelling for an address, so "%7Efoo" and "~foo", or Japanese and its escapes, compare equal.
function normalize(path: string): string {
  return path
    .replace(/%[0-9a-f]{2}/gi, (code) => {
      const char = String.fromCharCode(Number.parseInt(code.slice(1), 16));
      return UNRESERVED.test(char) ? char : code.toUpperCase();
    })
    .replace(/[^\p{ASCII}]+/gu, (text) => encodeURIComponent(text));
}

function parseGroups(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let namingAgents = false;
  for (const line of text
    .replace(/^\uFEFF/, "")
    .slice(0, MAX_ROBOTS_CHARS)
    .split(/\r\n|\r|\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(line.replace(/#.*$/, ""));
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!;
    if (key === "user-agent") {
      if (!current || !namingAgents) {
        current = { agents: [], rules: [], crawlDelayMs: 0 };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      namingAgents = true;
      continue;
    }
    if (key !== "allow" && key !== "disallow" && key !== "crawl-delay") continue;
    namingAgents = false;
    if (!current) continue;
    if (key === "crawl-delay") current.crawlDelayMs = Math.max(0, Number(value) * 1000 || 0);
    else if (value) current.rules.push({ allow: key === "allow", pattern: normalize(value) });
  }
  return groups;
}

export function parseRobots(text: string, agent: string): RobotsRules {
  const groups = parseGroups(text);
  const name = agent.toLowerCase();
  const ours = groups.filter((group) =>
    group.agents.some((token) => /^[a-z_-]+/.exec(token)?.[0] === name),
  );
  const chosen = ours.length > 0 ? ours : groups.filter((group) => group.agents.includes("*"));
  return {
    rules: chosen.flatMap((group) => group.rules),
    crawlDelayMs: Math.max(0, ...chosen.map((group) => group.crawlDelayMs)),
  };
}

function matches(pattern: string, path: string): boolean {
  const toEnd = pattern.endsWith("$");
  const parts = (toEnd ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts.shift()!;
  if (!path.startsWith(first)) return false;
  let at = first.length;
  const last = parts.pop();
  if (last === undefined) return !toEnd || at === path.length;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  if (toEnd) return path.length - last.length >= at && path.endsWith(last);
  return path.indexOf(last, at) !== -1;
}

export function robotsAllow({ rules }: RobotsRules, url: string): boolean {
  const { pathname, search } = new URL(url);
  const path = normalize(pathname + search);
  let best: { allow: boolean; pattern: string } | null = null;
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    const longer = best === null || rule.pattern.length > best.pattern.length;
    const allowOnTie = rule.allow && rule.pattern.length === best?.pattern.length;
    if (longer || allowOnTie) best = rule;
  }
  return best?.allow ?? true;
}
