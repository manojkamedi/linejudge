// What goes into the package of the extension. It is built into a folder of its own, so no build has to come first.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles, PackageManager } from "@vscode/vsce";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const source = join(root, "packages/vscode");
const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

let base: string;
beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "linejudge-package-")));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("the package of the extension", { timeout: 30_000 }, () => {
  let extension: string;
  let notices: string;
  beforeAll(() => {
    extension = join(base, "extension");
    const skipped = ["dist", ".vscode-test", "linejudge.vsix"].map((name) => join(source, name));
    cpSync(source, extension, { recursive: true, filter: (path) => !skipped.includes(path) });
    const build = spawnSync(process.execPath, [join(source, "build.mjs"), join(extension, "dist")], {
      encoding: "utf8",
    });
    expect(build).toMatchObject({ status: 0, stderr: "" });
    notices = read(join(extension, "dist/THIRD_PARTY_NOTICES.txt"));
  }, 30_000);

  test("holds these files and no others", async () => {
    const files = await listFiles({ cwd: extension, packageManager: PackageManager.None });
    expect(files.map((file) => file.replaceAll("\\", "/")).sort()).toEqual([
      "CHANGELOG.md",
      "LICENSE",
      "README.md",
      "dist/THIRD_PARTY_NOTICES.txt",
      "dist/extension.js",
      "icon.png",
      "package.json",
    ]);
  });

  test("passes on the license of every package in the bundle", () => {
    const titles = [...notices.matchAll(/^(\S+) (\d\S*) \([^)]+\)\nhttps:\/\/www\.npmjs\.com\//gm)];
    const names = titles.map(([, name = ""]) => name);
    // The packages that the engine asks for, and one that comes along with them.
    const { dependencies } = JSON.parse(read(join(root, "packages/core/package.json")));
    expect(names).toEqual(expect.arrayContaining([...Object.keys(dependencies), "micromark"]));
    for (const [, name = "", version] of titles) {
      const folder = join(root, "node_modules", name);
      expect(JSON.parse(read(join(folder, "package.json"))).version, name).toBe(version);
      const license = readdirSync(folder).find((file) => /^license/i.test(file)) ?? "";
      expect(notices, name).toContain(read(join(folder, license)).trim());
    }
  });
});

describe("the notices", () => {
  /** Puts a package with these files into a folder and asks for the notices of a bundle that uses it. */
  const noticesOf = async (folder: string, files: Record<string, string>) => {
    mkdirSync(join(base, folder), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(base, folder, name), text);
    const { thirdPartyNotices } = await import(new URL("../notices.mjs", import.meta.url).href);
    return thirdPartyNotices(["packages/core/src/index.ts", `${folder}/lib/index.js`], base) as string;
  };
  const manifest = JSON.stringify({ name: "@some/inner", version: "1.2.3", license: "Apache-2.0" });

  test("cover a package inside another one, with its own notice file", async () => {
    const folder = "node_modules/outer/node_modules/@some/inner";
    const files = { "package.json": manifest, "LICENSE-APACHE": "The terms.\r\nMore.\r\n", NOTICE: "By someone.\n" };
    expect(await noticesOf(folder, files)).toContain(
      "@some/inner 1.2.3 (Apache-2.0)\nhttps://www.npmjs.com/package/@some/inner/v/1.2.3\n\nThe terms.\nMore.\n\nBy someone.\n",
    );
  });

  test("stop the build when a package has no license file", async () => {
    await expect(noticesOf("node_modules/bare", { "package.json": manifest, NOTICE: "Mine." })).rejects.toThrow(
      "node_modules/bare has no license file",
    );
  });
});
