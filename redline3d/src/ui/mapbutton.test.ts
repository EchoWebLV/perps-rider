import { afterEach, describe, expect, test, vi } from "vitest";
import { createMapButton } from "./mapbutton";

// The repo has no jsdom; UI is tested against a minimal hand-rolled DOM stub
// (same approach as coins.test.ts). onTap wires the handler via addEventListener, so we
// fire it through `.click()` — the keyboard/mouse fallback path onTap still honors.
class FakeElement {
  tag: string;
  type = "";
  className = "";
  innerHTML = "";
  textContent = "";
  style: Record<string, string> = { cssText: "" };
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeElement[] = [];
  onclick: (() => void) | null = null;
  listeners: Record<string, Array<(e: unknown) => void>> = {};
  constructor(tag = "div") { this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  appendChild(c: FakeElement) { this.children.push(c); return c; }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn); }
  // real-DOM click(): fire the registered "click" listeners AND the onclick property
  click() { for (const fn of this.listeners["click"] ?? []) fn({ type: "click" }); this.onclick?.(); }
  querySelector(sel: string): FakeElement | null {
    const match = (e: FakeElement) =>
      sel.startsWith("[") ? e.dataset[sel.slice(1, -1).replace(/^data-/, "")] !== undefined : e.tag === sel;
    const walk = (e: FakeElement): FakeElement | null => {
      for (const c of e.children) { if (match(c)) return c; const r = walk(c); if (r) return r; }
      return null;
    };
    return walk(this);
  }
}

function installFakeDocument() {
  vi.stubGlobal("document", { createElement: (tag: string) => new FakeElement(tag) });
}

describe("createMapButton", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("creates a button, fires onClick, and toggles visibility", () => {
    installFakeDocument();
    const parent = new FakeElement();
    const onClick = vi.fn();

    const mb = createMapButton(parent as unknown as HTMLElement, onClick);
    const btn = parent.querySelector("button")!;
    expect(btn).toBeTruthy();
    expect(btn.attrs["aria-label"]).toBe("Back to hub");
    expect(btn.innerHTML).toContain("<svg");
    expect(btn.innerHTML).not.toContain("LOBBY");
    expect(btn.innerHTML).not.toMatch(/😂|🔥|💀/);

    btn.click();
    expect(onClick).toHaveBeenCalledOnce();

    mb.setVisible(false);
    expect((mb.el as unknown as FakeElement).style.display).toBe("none");
    mb.setVisible(true);
    expect((mb.el as unknown as FakeElement).style.display).toBe("grid");
  });

  test("without a top bar it pins itself top-right, left of the menu, riding the safe-area inset", () => {
    installFakeDocument();
    const parent = new FakeElement();

    const mb = createMapButton(parent as unknown as HTMLElement, vi.fn());

    const css = (mb.el as unknown as FakeElement).style.cssText;
    expect(css).toContain("position:absolute");
    expect(css).toContain("env(safe-area-inset-top)");
    expect(css).toContain("env(safe-area-inset-right)");
    expect(css).toContain("width:40px");
  });

  test("sits in the top bar's #navslot when there is one", () => {
    installFakeDocument();
    const parent = new FakeElement();
    const slot = new FakeElement("div");
    parent.appendChild(slot);
    parent.querySelector = (sel: string) => (sel === "#navslot" ? slot : null);

    const mb = createMapButton(parent as unknown as HTMLElement, vi.fn());

    expect(slot.children[0]).toBe(mb.el);
    expect((mb.el as unknown as FakeElement).style.cssText).not.toContain("position:absolute");
  });
});
