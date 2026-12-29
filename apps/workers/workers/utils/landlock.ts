// Runs a node script under Landlock (https://docs.kernel.org/userspace-api/landlock.html),
// a Linux kernel sandbox that lets an unprivileged process give up file access.
// The parsers handle untrusted content, but run as the same user as the worker:
// without this, a compromised one could read the database, the assets and the
// worker's own environment (through /proc).
//
// Only file contents and directories are protected: the network, and changing
// files' modes and owners, aren't restricted. It's best-effort: it needs
// Linux 6.2 or newer and util-linux 2.41 or newer (for setpriv, both true for
// the Docker image on a recent host). Otherwise the script runs without it.
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { execa, ExecaError } from "execa";

import logger from "@karakeep/shared/logger";

import { subprocessEnv } from "./subprocessEnv";

// What node needs from the system. /etc is listed file by file, since it can
// hold secrets (e.g. /etc/karakeep/karakeep.env on non-Docker installs).
const SYSTEM_PATHS = [
  "/usr",
  "/lib",
  "/lib64",
  "/dev/null",
  "/dev/urandom",
  "/etc/ld.so.cache",
  "/etc/localtime",
  // DNS
  "/etc/gai.conf",
  "/etc/host.conf",
  "/etc/hosts",
  "/etc/nsswitch.conf",
  "/etc/resolv.conf",
  // TLS
  "/etc/ssl/certs",
  "/etc/ssl/openssl.cnf",
];

function getReadablePaths(scriptPath: string): string[] {
  const scriptsDir = path.dirname(scriptPath);
  return [
    ...SYSTEM_PATHS,
    process.execPath,
    // The built output, and every node_modules that node looks for its
    // dependencies in.
    path.dirname(scriptsDir),
    path.join(scriptsDir, "../../package.json"),
    ...(createRequire(scriptPath).resolve.paths("any-package") ?? []),
    // Custom CAs, which subprocessEnv passes on.
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    ...(process.env.SSL_CERT_DIR?.split(":") ?? []),
  ].filter((p): p is string => !!p && fs.existsSync(p));
}

function getSetprivArgs(scriptPath: string, workDir: string): string[] {
  const rules = getReadablePaths(scriptPath).map((p) =>
    // The kernel rejects directory rights on files.
    fs.statSync(p).isDirectory()
      ? `path-beneath:execute,read-file,read-dir:${p}`
      : `path-beneath:execute,read-file:${p}`,
  );
  rules.push(
    `path-beneath:read-file,read-dir,write-file,make-reg,truncate:${workDir}`,
  );
  return [
    "--no-new-privs",
    "--landlock-access",
    "fs",
    ...rules.flatMap((rule) => ["--landlock-rule", rule]),
  ];
}

// Checks that the rules take effect (this process's environment must not be
// readable), and that the script still loads under them: some layouts, e.g.
// pnpm's global store, symlink the dependencies to outside the allowed paths.
// jsdom is loaded explicitly, since the HTML parser only imports it on demand.
async function probe(
  setprivArgs: string[],
  scriptPath: string,
): Promise<boolean> {
  if (process.env.KARAKEEP_DISABLE_PRIVILEGE_DROP === "true") {
    return false;
  }
  try {
    await execa(
      "setpriv",
      [
        ...setprivArgs,
        process.execPath,
        "-e",
        `let restricted = false;
         try { fs.readFileSync("/proc/${process.pid}/environ"); } catch { restricted = true; }
         if (!restricted) throw new Error("the restrictions had no effect");
         require("node:module").createRequire(${JSON.stringify(scriptPath)})("jsdom");
         import(${JSON.stringify(pathToFileURL(scriptPath).href)}).then(() => process.exit(0));`,
      ],
      subprocessEnv(),
    );
    logger.info("[Landlock] The parsers run with restricted file access.");
    return true;
  } catch (e) {
    // Not the error's message, which has the whole (long) command.
    const reason =
      e instanceof ExecaError ? e.stderr || e.originalMessage : String(e);
    logger.warn(
      `[Landlock] Couldn't restrict the parsers' file access, running them without it: ${reason}`,
    );
    return false;
  }
}

let supported: Promise<boolean> | undefined;

/**
 * Wraps the command that runs `scriptPath` so that it can only read what node
 * needs to run it, and only write to `workDir`. setpriv execs the command, so
 * its pid, signals and exit code stay the command's own.
 */
export async function withLandlock(
  command: { cmd: string; args: string[] },
  scriptPath: string,
  workDir: string,
): Promise<{ cmd: string; args: string[] }> {
  const setprivArgs = getSetprivArgs(scriptPath, workDir);
  supported ??= probe(setprivArgs, scriptPath);
  if (!(await supported)) {
    return command;
  }
  return {
    cmd: "setpriv",
    args: [...setprivArgs, command.cmd, ...command.args],
  };
}
