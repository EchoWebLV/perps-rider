// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createHud } from "./hud";
import { createHighwayControls } from "./highway-controls";

describe("HUD open-ended position timer", () => {
  it("shows OPEN instead of a countdown for an open-ended position", () => {
    const mount = document.createElement("div");
    const hud = createHud(mount);
    hud.setOpenPosition(true);
    hud.setTimer(12, true);
    expect(mount.querySelector("#timer")?.textContent).toBe("OPEN");
  });

  it("returns to the normal countdown after the position closes", () => {
    const mount = document.createElement("div");
    const hud = createHud(mount);
    hud.setOpenPosition(true);
    hud.setOpenPosition(false);
    hud.setTimer(60, false);
    expect(mount.querySelector("#timer")?.textContent).toBe("1:00");
  });
});

describe("HUD price decimals", () => {
  const shown = (p: number) => {
    const mount = document.createElement("div");
    createHud(mount).setPrice(p, true);
    return mount.querySelector("#solpx")?.textContent;
  };

  it("shows a sub-cent move on SOL (4 decimals under $1,000)", () => {
    expect(shown(86.58475957)).toBe("$86.5848");
  });

  it("shows 3 decimals from $1,000 (ETH)", () => {
    expect(shown(2120.4669408)).toBe("$2120.467");
  });

  it("keeps cents from $10,000 (BTC)", () => {
    expect(shown(74742.3269343)).toBe("$74742.33");
  });

  it("shows a dash before the first price", () => {
    expect(shown(0)).toBe("$—");
  });
});

describe("Highway control placement", () => {
  it("keeps the leverage slider inside the dock flow and interactive", () => {
    const mount = document.createElement("div");
    const hud = createHud(mount);
    const commits: number[] = [];
    const controls = createHighwayControls(hud.highwayMount, { onCommit: (lev) => commits.push(lev) });
    controls.show();
    const panel = hud.highwayMount.querySelector("section") as HTMLElement;
    const slider = panel.querySelector("input") as HTMLInputElement;
    expect(panel.style.position).toBe("relative");
    expect(panel.style.bottom).toBe("");
    slider.value = "250";
    slider.dispatchEvent(new Event("input"));
    slider.dispatchEvent(new Event("change"));
    expect(commits).toEqual([250]);
  });
});
