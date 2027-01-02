import { execFileSync } from "child_process";
import * as path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

// The directory holding the e2e docker-compose.yml.
const composeDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

// Launches a parser the way the workers do, but with a script that tries to
// read a file in the data directory (/tmp here) and one in its work directory.
const readFilesScript = `
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";

const dist = "/app/apps/workers/dist/";
const chunk = fs.readdirSync(dist).find((f) => /^subprocessScript-.*\\.js$/.test(f));
const getScriptCommand = Object.values(await import(dist + chunk)).find(
  (f) => f.name === "getScriptCommand",
);

const workDir = fs.mkdtempSync(process.env.DATA_DIR + "/landlock-test-");
const files = { data: workDir + ".txt", work: workDir + "/file.txt" };
for (const file of Object.values(files)) {
  fs.writeFileSync(file, "readable");
}
const { cmd, args } = await getScriptCommand("parsePdfSubprocess", 512, workDir);
const readFiles = \`
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { return e.code; } };
  const files = \${JSON.stringify(files)};
  console.log(JSON.stringify({ data: read(files.data), work: read(files.work) }));
\`;
// The last argument is the parser's script.
console.log(execFileSync(cmd, [...args.slice(0, -1), "-e", readFiles], { encoding: "utf8" }));
`;

// "web" runs the workers as root, and "sandbox" as the node user.
describe.each(["web", "sandbox"])("Parsers' file access (%s)", (service) => {
  it("is restricted to their work directory", () => {
    const output = execFileSync(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        service,
        "node",
        "--input-type=module",
        "-e",
        readFilesScript,
      ],
      { cwd: composeDir, encoding: "utf8" },
    );
    // The workers' logs come first.
    const result = output.trim().split("\n").at(-1);
    expect(JSON.parse(result!), output).toEqual({
      data: "EACCES",
      work: "readable",
    });
  });
});
