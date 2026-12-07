import { describe, expect, test } from "vitest";
import gamePage from "../../play/index.html?raw";
import { cssUrl } from "./paper-textures";

describe("cssUrl", () => {
  test("reads the game page's two noise textures as SVG data URLs (what bakePaperTextures draws)", () => {
    for (const name of ["--crinkle", "--grain"]) {
      const decl = new RegExp(`${name}:\\s*(url\\(.*?\\));?\\s*$`, "m").exec(gamePage);
      expect(decl, name).not.toBeNull();
      const src = cssUrl(decl![1]);
      expect(src?.startsWith("data:image/svg+xml"), name).toBe(true);
      expect(src).toContain("feTurbulence");
    }
  });

  test("takes double, single and no quotes, with spaces around", () => {
    expect(cssUrl(` url("data:image/svg+xml,a='b'") `)).toBe("data:image/svg+xml,a='b'");
    expect(cssUrl("url('x.svg')")).toBe("x.svg");
    expect(cssUrl("url(x.svg)")).toBe("x.svg");
  });

  test("leaves anything that isn't a plain url() alone, so a baked value is never baked twice", () => {
    expect(cssUrl("image-set(url(blob:x) 3x)")).toBeNull();
    expect(cssUrl("none")).toBeNull();
    expect(cssUrl("")).toBeNull();
  });
});
