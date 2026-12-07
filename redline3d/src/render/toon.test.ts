import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { STYLE_DEFAULT, isRenderStyle } from "./toon";

describe("render style default", () => {
  it("always boots PAPER (PaperWheels is paper only — a stored classic/toon pick is ignored)", async () => {
    expect(STYLE_DEFAULT).toBe("paper");
    const src = await readFile(new URL("./toon.ts", import.meta.url), "utf8");
    expect(src).toMatch(/function loadStyle\(\): RenderStyle \{ return STYLE_DEFAULT; \}/);
    expect(src).not.toMatch(/"toon\.enabled"/); // the old toggle key is never read
  });
  it("accepts only the three styles", () => {
    for (const s of ["classic", "toon", "paper"]) expect(isRenderStyle(s)).toBe(true);
    for (const s of [null, "", "true", "PAPER", 1]) expect(isRenderStyle(s)).toBe(false);
  });
});
