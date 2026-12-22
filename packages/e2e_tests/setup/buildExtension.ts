import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import type { TestProject } from "vitest/node";

export default async function ({ provide }: TestProject) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const extensionRoot = path.resolve(
    __dirname,
    "../../../apps/browser-extension",
  );

  const extensionDir = fs.mkdtempSync(path.join(os.tmpdir(), "karakeep-ext-"));
  const extensionWithHostPermDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "karakeep-ext-hostperm-"),
  );
  const cleanup = () => {
    fs.rmSync(extensionDir, { recursive: true, force: true });
    fs.rmSync(extensionWithHostPermDir, { recursive: true, force: true });
  };

  try {
    console.log(`Building browser extension into ${extensionDir}...`);
    execSync(`pnpm exec vite build --outDir "${extensionDir}" --emptyOutDir`, {
      cwd: extensionRoot,
      stdio: "inherit",
    });

    // Client-side crawling requires the optional `<all_urls>` host permission,
    // whose native browser grant dialog cannot be automated. Prepare a sibling
    // build with `<all_urls>` granted at install time for those tests.
    fs.cpSync(extensionDir, extensionWithHostPermDir, { recursive: true });
    const manifestPath = path.join(extensionWithHostPermDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      host_permissions?: string[];
      optional_host_permissions?: string[];
    };
    manifest.host_permissions = Array.from(
      new Set([...(manifest.host_permissions ?? []), "<all_urls>"]),
    );
    if (manifest.optional_host_permissions) {
      manifest.optional_host_permissions =
        manifest.optional_host_permissions.filter((p) => p !== "<all_urls>");
      if (manifest.optional_host_permissions.length === 0) {
        delete manifest.optional_host_permissions;
      }
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  } catch (error) {
    cleanup();
    throw error;
  }

  provide("extensionDir", extensionDir);
  provide("extensionWithHostPermDir", extensionWithHostPermDir);

  return cleanup;
}

declare module "vitest" {
  export interface ProvidedContext {
    extensionDir: string;
    extensionWithHostPermDir: string;
  }
}
