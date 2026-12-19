// node scripts/version.mjs set 0.2.0     writes the version everywhere
// node scripts/version.mjs check v0.2.0  fails when any place has another version
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** Every place that holds the version, and the pattern around it. */
const PLACES = [
  ["packages/core/package.json", /^( {2}"version": ")([^"]+)(")/m],
  ["packages/cli/package.json", /^( {2}"version": ")([^"]+)(")/m],
  ["packages/cli/package.json", /("linejudge-core": ")([^"]+)(")/],
  ["packages/vscode/package.json", /^( {2}"version": ")([^"]+)(")/m],
  ["bench/package.json", /("linejudge-core": ")([^"]+)(")/],
  ["README.md", /(uses: manojkamedi\/linejudge@v)([\d.]+)(\r?\n)/],
  ["docs/REFERENCE.md", /(uses: manojkamedi\/linejudge@v)([\d.]+)(\r?\n)/],
  ["action.yml", /(description: Version of linejudge on npm\.\r?\n\s+default: ")([^"]+)(")/],
];

const [command, given = ""] = process.argv.slice(2);
const version = given.replace(/^v/, "");
if (!["set", "check"].includes(command) || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: node scripts/version.mjs <set|check> <version>, for example 0.2.0");
  process.exit(2);
}

for (const [path, pattern] of PLACES) {
  const text = readFileSync(file(path), "utf8");
  const found = pattern.exec(text)?.[2];
  if (found === undefined) throw new Error(`No version found in ${path}`);
  if (command === "set") writeFileSync(file(path), text.replace(pattern, `$1${version}$3`));
  else if (found !== version) {
    console.error(`${path} has ${found}, not ${version}`);
    process.exitCode = 1;
  }
}
if (command === "set") console.log(`Set ${version}. Now run npm install, so that package-lock.json follows.`);
