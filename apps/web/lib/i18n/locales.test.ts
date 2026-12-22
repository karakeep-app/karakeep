import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LOCALES_DIR = path.join(__dirname, "locales");
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
// `{{placeholders}}` and numbered `<1>…</1>` tags.
const PLACEHOLDER = /\{\{[^}]+\}\}|<\/?\d+>/g;

function flatten(obj: object, prefix = ""): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object") {
      Object.assign(out, flatten(value, p));
    } else {
      out[p] = value;
    }
  }
  return out;
}

function load(locale: string) {
  return flatten(
    JSON.parse(
      fs.readFileSync(
        path.join(LOCALES_DIR, locale, "translation.json"),
        "utf8",
      ),
    ),
  );
}

function placeholders(s: string) {
  return (s.match(PLACEHOLDER) ?? []).sort();
}

const en = load("en");
const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((l) => l !== "en")
  .filter((l) => fs.existsSync(path.join(LOCALES_DIR, l, "translation.json")));

describe.each(locales)("%s translation.json", (locale) => {
  const strings = load(locale);

  // The en value a locale key translates: itself, or the `_other` form for
  // plural categories en doesn't use (`_few`, `_many`, ...).
  function source(key: string) {
    return en[key] ?? en[key.replace(PLURAL_SUFFIX, "_other")];
  }

  it("has no keys that en lacks", () => {
    const obsolete = Object.keys(strings).filter(
      (k) => source(k) === undefined,
    );
    expect(obsolete).toEqual([]);
  });

  it("has no empty strings", () => {
    const empty = Object.keys(strings).filter((k) => strings[k] === "");
    expect(empty).toEqual([]);
  });

  it("keeps en's placeholders and tags", () => {
    const broken = Object.entries(strings)
      // Singular forms may spell out the number instead of `{{count}}`.
      .filter(([k]) => !/_(zero|one|two)$/.test(k))
      .filter(([k, v]) => {
        const s = source(k);
        return (
          typeof s === "string" &&
          typeof v === "string" &&
          placeholders(s).join(" ") !== placeholders(v).join(" ")
        );
      })
      .map(([k]) => k);
    expect(broken).toEqual([]);
  });
});
