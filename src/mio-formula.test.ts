import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { invalidChars, sanitizeComments } from "./mio-formula";

const dir = import.meta.dir + "/../screeners/marketinout";
const files = [...new Glob("**/*.mio").scanSync(dir)];

describe("MarketInOut formulas", () => {
  test.each(files)("%s uses only editor-valid characters", async file => {
    expect(invalidChars(await Bun.file(`${dir}/${file}`).text())).toEqual([]);
  });
});

describe("sanitizeComments", () => {
  test("rewrites invalid comment characters", () => {
    expect(sanitizeComments("/* base: F&O; 10% rsi`s yesterday's */\nexch(nse)")).toBe(
      "/* base - F and O, 10 pct rsis yesterdays */\nexch(nse)",
    );
  });

  test("leaves formula code untouched", () => {
    const code = "exch(nse)\nand c > c[1]";
    expect(sanitizeComments(code)).toBe(code);
  });

  test("output passes validation", () => {
    expect(invalidChars(sanitizeComments("/* a: b; c & d | e ~ f % \"g\" */ x"))).toEqual([]);
  });
});
