import { afterEach, describe, expect, test, vi } from "vitest";
import { createCoinCounter } from "./coins";

class FakeElement {
  children: FakeElement[] = [];
  className = "";
  id = "";
  style = { cssText: "" };
  textContent = "";
  private html = "";

  classList = {
    add: vi.fn(),
    remove: vi.fn(),
  };

  get innerHTML() {
    return this.html;
  }

  set innerHTML(value: string) {
    this.html = value;
    if (value.includes('id="coinTotal"')) {
      const total = new FakeElement();
      total.id = "coinTotal";
      total.className = "num coin-total";
      this.children.push(total);
    }
  }

  get offsetWidth() {
    return 0;
  }

  appendChild(child: FakeElement) {
    this.children.push(child);
    return child;
  }

  querySelector(selector: string) {
    if (!selector.startsWith("#")) return null;
    return this.children.find((child) => child.id === selector.slice(1)) ?? null;
  }

  setAttribute() {}
}

function installFakeDocument() {
  const head = new FakeElement();
  vi.stubGlobal("document", {
    createElement: () => new FakeElement(),
    head,
  });
}

describe("createCoinCounter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("is a one-line pill in the top bar's #tally slot", () => {
    installFakeDocument();
    const parent = new FakeElement();
    const tally = new FakeElement();
    tally.id = "tally";
    parent.children.push(tally);

    createCoinCounter(parent as unknown as HTMLElement);

    expect(parent.children).toEqual([tally]);
    expect(tally.children[0].className).toContain("pill");
    expect(tally.children[0].style.cssText).toContain("flex:none");
  });

  test("falls back to the parent without a top bar", () => {
    installFakeDocument();
    const parent = new FakeElement();

    createCoinCounter(parent as unknown as HTMLElement);

    expect(parent.children[0].className).toContain("pill");
  });

  test("stays put in lobby mode (the bar holds it in both modes)", () => {
    installFakeDocument();
    const parent = new FakeElement();

    const counter = createCoinCounter(parent as unknown as HTMLElement);
    const before = { ...parent.children[0].style };
    counter.setLobbyPosition(true);
    expect(parent.children[0].style).toEqual(before);
    counter.setVisible(false);
    expect((parent.children[0].style as { display?: string }).display).toBe("none");
    counter.setVisible(true);
    expect((parent.children[0].style as { display?: string }).display).toBe("inline-flex");
  });
});
