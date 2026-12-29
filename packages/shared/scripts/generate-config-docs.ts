import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

import { allEnv, envDocs } from "../configSchema.ts";

const page = new URL(
  "../../../docs/docs/03-configuration/01-environment-variables.md",
  import.meta.url,
);

// Use input defaults so prefaults and transformed values are shown as users
// would enter them (e.g. a comma-separated string instead of an array).
const input = z.toJSONSchema(allEnv, { io: "input" });
const sections = new Map<string, string[]>();
for (const [name, schema] of Object.entries(allEnv.shape)) {
  const docs = envDocs.get(schema);
  if (!docs) {
    throw new Error(`Document ${name} in configSchema.ts or mark it hidden.`);
  }
  if ("hidden" in docs) {
    continue;
  }

  const field = input.properties?.[name];
  if (typeof field !== "object") {
    throw new Error(`Missing input schema for ${name}`);
  }
  const required =
    docs.required ?? (input.required?.includes(name) ? "Yes" : "No");
  const value =
    field.default === undefined
      ? (docs.defaultDescription ?? "Not set")
      : field.default === ""
        ? '`""`'
        : String(field.default);
  const choices = field.enum?.map((item) => `\`${item}\``).join(", ");
  const description = choices
    ? `${docs.description} Allowed values are ${choices}.`
    : docs.description;
  const cells = [name, required, value, description].map((cell) =>
    cell.replaceAll("|", "\\|").replaceAll("\n", " "),
  );

  const rows = sections.get(docs.section) ?? [];
  rows.push(`| ${cells.join(" | ")} |`);
  sections.set(docs.section, rows);
}

const original = readFileSync(page, "utf8");
const generated = original.replace(
  /^<div className="config-table" data-section="(\w+)">\n(?:\|.*\n|\n)*<\/div>$/gm,
  (_, section: string) => {
    const rows = sections.get(section);
    if (!rows) {
      throw new Error(`Unknown or duplicate config section: ${section}`);
    }
    sections.delete(section);
    return [
      `<div className="config-table" data-section="${section}">`,
      "",
      "| Name | Required | Default | Description |",
      "| --- | --- | --- | --- |",
      ...rows,
      "",
      "</div>",
    ].join("\n");
  },
);
if (sections.size) {
  throw new Error(
    `Missing config tables for ${[...sections.keys()].join(", ")}`,
  );
}

if (process.argv.includes("--check")) {
  if (generated !== original) {
    throw new Error(
      "Configuration docs are out of date. Run pnpm docs:config.",
    );
  }
} else {
  writeFileSync(page, generated);
}
