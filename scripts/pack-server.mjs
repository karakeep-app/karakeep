// Build the two installable server packages without publishing the private
// workspace manifests. Run from the repo root with Node 26.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { build } from "tsdown";

import workersConfig from "../apps/workers/tsdown.config.ts";

const version = process.argv[2];
if (!version) throw new Error("Usage: pnpm pack:server <version>");

execFileSync("pnpm", ["build"], { cwd: "apps/web", stdio: "inherit" });

const output = resolve("dist/server");
rmSync(output, { recursive: true, force: true });
const web = join(output, "web");
const workers = join(output, "workers");
mkdirSync(web, { recursive: true });
mkdirSync(workers);

function manifest(dir) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
}

function dependencies(names) {
  return Object.fromEntries(
    names.map((name) => [name, manifest(join("node_modules", name)).version]),
  );
}

function pack(dir, app, options) {
  const pkg = {
    name: `@karakeep/${app}`,
    version,
    type: "module",
    license: "AGPL-3.0-only",
    repository: "github:karakeep-app/karakeep",
    engines: { node: ">=26" },
    ...options,
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  cpSync("LICENSE", join(dir, "LICENSE"));
  execFileSync("npm", ["pack", "--silent", "--pack-destination", output], {
    cwd: dir,
    stdio: "inherit",
  });
}

const next = "apps/web/.next";
const standalone = join(next, "standalone/apps/web");
cpSync(join(standalone, "server.js"), join(web, "server.js"));
cpSync(join(standalone, ".next"), join(web, ".next"), {
  recursive: true,
  filter: (path) => !path.endsWith("/node_modules"),
});
cpSync(join(next, "static"), join(web, ".next/static"), { recursive: true });
cpSync("apps/web/public", join(web, "public"), { recursive: true });

// Ship the traced server runtime instead of installing Next's compiler.
const bundled = [
  "next",
  "react",
  "react-dom",
  "@next/env",
  "@swc/helpers",
  "styled-jsx",
  "client-only",
  "@opentelemetry/api",
  "semver",
];
for (const name of bundled) {
  const dir = join(web, "node_modules", name);
  cpSync(join(next, "standalone/node_modules", name), dir, { recursive: true });
  for (const file of globSync(["LICENSE", "license.md"], {
    cwd: join("node_modules", name),
  })) {
    cpSync(join("node_modules", name, file), join(dir, file));
  }
  // The traced packages contain only server code. Don't advertise build
  // dependencies (e.g. PostCSS and SWC) that aren't in the trace.
  const pkg = manifest(dir);
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (!bundled.includes(dep)) delete pkg.dependencies[dep];
  }
  delete pkg.optionalDependencies;
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
}
const webDeps = dependencies([...bundled, "better-sqlite3"]);

// Turbopack requires external packages by hashed names. npm pack drops the
// symlinks in .next/node_modules, so express them as exact npm aliases.
const links = join(standalone, ".next/node_modules");
for (const alias of globSync(["[!@]*", "@*/*"], { cwd: links })) {
  const pkg = manifest(join(links, alias));
  webDeps[alias] = `npm:${pkg.name}@${pkg.version}`;
}

execFileSync(
  "pnpm",
  [
    "exec",
    "rolldown",
    "migrate.ts",
    "--platform",
    "node",
    "--format",
    "cjs",
    "--external",
    "better-sqlite3",
    "--file",
    join(web, "migrate.cjs"),
  ],
  { cwd: "packages/db", stdio: "inherit" },
);
cpSync("packages/db/drizzle", join(web, "drizzle"), { recursive: true });
writeFileSync(
  join(web, "web.js"),
  '#!/usr/bin/env node\nimport "./server.js";\n',
);
writeFileSync(
  join(web, "migrate.js"),
  `#!/usr/bin/env node
process.chdir(import.meta.dirname);
await import("./migrate.cjs");
`,
);
pack(web, "web", {
  bin: { "karakeep-web": "web.js", "karakeep-migrate": "migrate.js" },
  dependencies: webDeps,
  bundledDependencies: bundled,
});

// Keep native modules, packages that load sibling assets, and dotenv (which
// must run before the bundled config). Inline the other runtime dependencies.
const external = [
  "@duckduckgo/autoconsent",
  "better-sqlite3",
  "dotenv",
  "jsdom",
  "liteque",
  "node-cron",
  "patchright",
  "pdfjs-dist",
  "sharp",
  "tesseract.js",
  "tiktoken",
];
await build({
  ...workersConfig,
  config: false,
  cwd: resolve("apps/workers"),
  outDir: join(workers, "dist"),
  sourcemap: false,
  report: false,
  external: (id) =>
    external.some((name) => id === name || id.startsWith(name + "/")),
  noExternal: [/.*/],
});

// Ship the workspace's patched browser driver. Consumers installing from
// npm don't apply pnpm-workspace.yaml's patch to patchright-core.
for (const name of ["patchright", "patchright-core"]) {
  cpSync(join("node_modules", name), join(workers, "node_modules", name), {
    recursive: true,
    filter: (path) => !path.endsWith("/node_modules"),
  });
}
writeFileSync(
  join(workers, "workers.js"),
  `#!/usr/bin/env node
import "dotenv/config";
import "./dist/index.js";
`,
);
pack(workers, "workers", {
  bin: { "karakeep-workers": "workers.js" },
  dependencies: dependencies(external),
  bundledDependencies: ["patchright"],
});
