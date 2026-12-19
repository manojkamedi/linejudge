// Bundles the extension into one file, so the package needs no node_modules.
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
rmSync(join(here, "dist"), { recursive: true, force: true });

await build({
  entryPoints: [join(here, "src/extension.ts")],
  outfile: join(here, "dist/extension.js"),
  // Finds linejudge-core through its source, as the type check does.
  tsconfig: join(here, "../../tsconfig.json"),
  bundle: true,
  platform: "node",
  // VS Code 1.128 runs on Node 24. CommonJS works in every editor that is based on it.
  target: "node22",
  format: "cjs",
  external: ["vscode"],
  minify: true,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
}).then(({ metafile }) => {
  const [output] = Object.values(metafile.outputs);
  console.log(`dist/extension.js ${Math.round(output.bytes / 1024)} KB`);
});
