// Bundles the extension into one file, so the package needs no node_modules.
// The result goes to dist, or to the folder that is given.
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { thirdPartyNotices } from "./notices.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const folder = resolve(process.argv[2] ?? join(here, "dist"));
rmSync(folder, { recursive: true, force: true });

await build({
  entryPoints: [join(here, "src/extension.ts")],
  outfile: join(folder, "extension.js"),
  // The metafile names every file relative to this folder.
  absWorkingDir: root,
  // Finds linejudge-core through its source, as the type check does.
  tsconfig: join(root, "tsconfig.json"),
  bundle: true,
  platform: "node",
  // VS Code 1.128 runs on Node 24. CommonJS works in every editor that is based on it.
  target: "node22",
  format: "cjs",
  external: ["vscode"],
  minify: true,
  // The licenses are in a file of their own.
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
}).then(({ metafile }) => {
  writeFileSync(join(folder, "THIRD_PARTY_NOTICES.txt"), thirdPartyNotices(Object.keys(metafile.inputs), root));
  const [output] = Object.values(metafile.outputs);
  console.log(`dist/extension.js ${Math.round(output.bytes / 1024)} KB`);
});
