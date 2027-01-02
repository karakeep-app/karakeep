// Resolves how to launch one of the standalone scripts in `apps/workers/scripts`
// as a separate node process with a bounded heap.
import { fileURLToPath } from "node:url";

import { withLandlock } from "./landlock";

// fileURLToPath rather than `.pathname`, which keeps URL escapes: a checkout in
// "/home/me/My Projects" would otherwise resolve to ".../My%20Projects/...".
function getScriptPath(scriptName: string): string {
  const currentUrl = import.meta.url;
  if (currentUrl.includes("/dist/")) {
    // Production: running from built output
    return fileURLToPath(new URL(`./scripts/${scriptName}.js`, currentUrl));
  }
  // Dev mode: running via tsx
  return fileURLToPath(new URL(`../../scripts/${scriptName}.ts`, currentUrl));
}

/** `workDir` is the only directory the script can write to. */
export async function getScriptCommand(
  scriptName: string,
  maxOldSpaceSizeMb: number,
  workDir: string,
): Promise<{ cmd: string; args: string[] }> {
  const scriptPath = getScriptPath(scriptName);
  const args = [`--max-old-space-size=${maxOldSpaceSizeMb}`, scriptPath];

  if (scriptPath.endsWith(".ts")) {
    // Dev mode: use tsx to run TypeScript directly. Not under Landlock, since
    // tsx needs more of the file system (its cache, the whole checkout, ...).
    return { cmd: "tsx", args };
  }

  return await withLandlock(
    { cmd: process.execPath, args },
    scriptPath,
    workDir,
  );
}
