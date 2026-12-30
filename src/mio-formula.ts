/**
 * MarketInOut formula character rules.
 *
 * The formula editor (validation_v7.js `chars_ok`) accepts only ASCII letters,
 * digits, newlines and the symbols below. Any other character, even inside a
 * comment, marks the textarea red and blocks Save/Run in the web UI, although
 * the server still runs the saved formula.
 */

export const MIO_ALLOWED_SYMBOLS = " =_()<>+-*.,/[]{}@'!^";

const isAllowed = (ch: string) =>
  /[A-Za-z0-9\n\r]/.test(ch) || MIO_ALLOWED_SYMBOLS.includes(ch);

export function invalidChars(formula: string): string[] {
  return [...new Set([...formula].filter(ch => !isAllowed(ch)))];
}

const COMMENT_REPLACEMENTS: Record<string, string> = {
  ":": " -",
  ";": ",",
  "&": " and ",
  "%": " pct",
  "'": "",
  "`": "",
  "\u2019": "",
  '"': "",
  "|": "/",
  "~": "about ",
  "\t": "  ",
};

/**
 * Rewrites invalid characters inside comments; formula code is left untouched.
 * Apostrophes are allowed by the editor but MarketInOut stores them as
 * backticks, which then fail validation, so they are dropped from comments.
 */
export function sanitizeComments(formula: string): string {
  return formula.replace(/\/\*[\s\S]*?\*\//g, comment =>
    [...comment]
      .map(ch => (ch !== "'" && isAllowed(ch) ? ch : COMMENT_REPLACEMENTS[ch] ?? " "))
      .join("")
      .replace(/(\S) {2,}(?=\S)/g, "$1 "),
  );
}

if (import.meta.main) {
  const { Glob } = await import("bun");
  const dir = import.meta.dir + "/../screeners/marketinout";
  const fix = process.argv.includes("--fix");
  let failed = false;
  for (const file of new Glob("**/*.mio").scanSync(dir)) {
    const path = `${dir}/${file}`;
    let text = await Bun.file(path).text();
    if (fix) {
      const next = sanitizeComments(text);
      if (next !== text) await Bun.write(path, (text = next));
    }
    const bad = invalidChars(text);
    if (bad.length) {
      failed = true;
      console.log(`${file}: ${bad.map(c => JSON.stringify(c)).join(" ")}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
