// Names the packages whose code is in the bundle, each with its license. MIT and ISC ask that their notice travels with
// every copy, and the bundle itself has no comments.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The folder of the package that a file belongs to. The last node_modules counts, because packages can be nested. */
const PACKAGE = /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/;
const LICENSE = /^(?:licen[cs]e|copying)(?:[.-].*)?$/i;
const NOTICE = /^notice(?:\..*)?$/i;

/**
 * @param {string[]} files Every file that went into the bundle, relative to the root, as in esbuild's metafile.
 * @param {string} root
 */
export function thirdPartyNotices(files, root) {
  const folders = new Set(files.flatMap((file) => PACKAGE.exec(file)?.[0] ?? []));
  const sections = [...folders].map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));
    const names = readdirSync(join(root, folder)).sort();
    const licenses = names.filter((file) => LICENSE.test(file));
    if (licenses.length === 0) throw new Error(`${folder} has no license file, so its notice cannot be passed on`);
    const texts = [...licenses, ...names.filter((file) => NOTICE.test(file))].map((file) =>
      readFileSync(join(root, folder, file), "utf8")
        .replaceAll("\r\n", "\n")
        .trim(),
    );
    const title = `${name} ${version} (${license})\nhttps://www.npmjs.com/package/${name}/v/${version}`;
    return [title, ...texts].join("\n\n");
  });
  const introduction = "Linejudge contains code from the packages below. Each one is followed by its own license.";
  return `${[introduction, ...sections.sort()].join(`\n\n${"-".repeat(80)}\n\n`)}\n`;
}
