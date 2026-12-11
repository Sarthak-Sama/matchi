import { describe, expect, it } from "vitest";

import { assertLocalDatabaseUrl } from "./db.js";

describe("assertLocalDatabaseUrl", () => {
  it("accepts localhost only", () => {
    expect(assertLocalDatabaseUrl("postgresql://u:p@localhost:5432/tokyo")).toContain("localhost");
    expect(() => assertLocalDatabaseUrl("postgresql://u:p@ep-x.aws.neon.tech/neondb")).toThrow(
      /local/,
    );
    expect(() => assertLocalDatabaseUrl("postgresql://u:p@db.example.com:5432/tokyo")).toThrow(
      /local/,
    );
    expect(() => assertLocalDatabaseUrl(undefined)).toThrow(/DATABASE_URL/);
  });

  it("does not put the URL in its error", () => {
    const url = "postgresql://secretuser:secretpass@db.example.com:5432/tokyo";
    expect(() => assertLocalDatabaseUrl(url)).toThrow(
      /^Refusing to run: DATABASE_URL does not point at a local Postgres$/,
    );
  });
});
