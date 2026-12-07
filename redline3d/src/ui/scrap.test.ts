import { afterEach, describe, expect, test, vi } from "vitest";
import { createScrapCounter } from "./scrap";

class FakeElement {
  children: FakeElement[] = [];
  className = "";
  id = "";
  style: { cssText: string; top?: string } = { cssText: "" };
  textContent = "";
  private html = "";

  classList = { add: vi.fn(), remove: vi.fn() };

  get innerHTML() { return this.html; }
  set innerHTML(value: string) {
    this.html = value;
    if (value.includes('id="scrapTotal"')) {
      const total = new FakeElement();
      total.id = "scrapTotal";
      this.children.push(total);
    }
  }

  get offsetWidth() { return 0; }
  appendChild(child: FakeElement) { this.children.push(child); return child; }
  querySelector(selector: string) {
    if (!selector.startsWith("#")) return null;
    return this.children.find((child) => child.id === selector.slice(1)) ?? null;
  }
  setAttribute() {}
}

function installFakeDocument() {
  vi.stubGlobal("document", {
    createElement: () => new FakeElement(),
    head: new FakeElement(),
  });
}

describe("createScrapCounter", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("is a one-line pill in the top bar's #tally slot and stays put in lobby mode", () => {
    installFakeDocument();
    const parent = new FakeElement();
    const tally = new FakeElement();
    tally.id = "tally";
    parent.children.push(tally);

    const counter = createScrapCounter(parent as unknown as HTMLElement);
    const chip = tally.children[0];
    expect(parent.children).toEqual([tally]);
    expect(chip.className).toContain("pill");
    expect(chip.innerHTML).toContain("<svg");

    const before = { ...chip.style };
    counter.setLobbyPosition(true);
    expect(chip.style).toEqual(before);
  });
});
