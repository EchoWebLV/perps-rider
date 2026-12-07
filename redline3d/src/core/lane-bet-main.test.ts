import { beforeAll, describe, expect, it } from "vitest";

let main = "";

function between(start: string, end: string): string {
  const from = main.indexOf(start);
  const to = main.indexOf(end, from + start.length);
  expect(from, `missing main.ts marker: ${start}`).toBeGreaterThanOrEqual(0);
  expect(to, `missing main.ts marker: ${end}`).toBeGreaterThan(from);
  return main.slice(from, to);
}

beforeAll(async () => {
  const fs = await import("node:fs/promises");
  main = await fs.readFile(new URL("../main.ts", import.meta.url), "utf8");
});

describe("main Clown Car lane-bet wiring", () => {
  it("setAbility drives the road tint on an already-built world", () => {
    const setAbility = between("const setAbility = (a?: CarAbility) => {", "\n};");
    expect(setAbility).toContain('world?.setLaneBet(a === "laneBet");');
  });

  // Equipping the Clown Car on home (or restoring it at boot) runs setAbility while `world` is
  // still null, so the setLaneBet above is a no-op. The lazy build must apply the current ability.
  it("ensureWorlds applies the equipped ability's lane bet to the freshly built world", () => {
    const build = between("function ensureWorlds(): void {", "function enterHome(): void {");
    const assign = build.indexOf("world = w;");
    const apply = build.indexOf('w.setLaneBet(ability === "laneBet");');
    expect(assign, "ensureWorlds must latch the built world").toBeGreaterThanOrEqual(0);
    expect(apply, "ensureWorlds must apply the current ability's lane bet").toBeGreaterThan(assign);
  });

  it("does not claim enterLobby re-applies the ability (it doesn't)", () => {
    expect(main).not.toContain("enterLobby re-applies via setAbility(ability)");
    const enter = between("function enterLobby() {", "function enterRaceFromHub() {");
    expect(enter).not.toContain("setAbility(");
  });
});
