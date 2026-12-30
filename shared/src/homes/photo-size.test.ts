import { describe, expect, it } from "vitest";
import { photoAt } from "./photo-size.js";

describe("pictures from a listing site", () => {
  it("asks Able for the width shown, and leaves other addresses alone", () => {
    const thumb = "https://img.able.co.jp/a/1.JPG?resize=133:*&output-quality=80";
    expect(photoAt(thumb, 800)).toBe(
      "https://img.able.co.jp/a/1.JPG?resize=800:*&output-quality=80",
    );
    const other = "https://example.com/1.jpg?resize=133:*";
    expect(photoAt(other, 800)).toBe(other);
  });
});
