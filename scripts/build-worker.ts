import { build } from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import JSZip from "jszip";

const require = createRequire(import.meta.url);

const outDir = path.resolve("dist-worker");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ["worker/handler.ts"],
  outfile: path.join(outDir, "index.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  external: ["@napi-rs/canvas", "pg-native"],
  banner: {
    js: 'import { createRequire as __pwCreateRequire } from "node:module"; const require = __pwCreateRequire(import.meta.url);',
  },
});

const zip = new JSZip();
zip.file("index.mjs", fs.readFileSync(path.join(outDir, "index.mjs")));
zip.file("package.json", JSON.stringify({ type: "module" }));

function addDir(src: string, dest: string) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const full = path.join(src, entry.name);
    const rel = path.posix.join(dest, entry.name);
    if (entry.isDirectory()) {
      addDir(full, rel);
    } else if (entry.isFile()) {
      zip.file(rel, fs.readFileSync(full));
    }
  }
}

for (const font of fs.readdirSync("public").filter((f) => /\.(ttf|otf)$/i.test(f))) {
  zip.file("public/" + font, fs.readFileSync(path.join("public", font)));
}
addDir("resources", "resources");
zip.file("certs/rds-global-bundle.pem", fs.readFileSync("certs/rds-global-bundle.pem"));

const canvasPkg = require.resolve("@napi-rs/canvas/package.json");
const canvasRoot = path.dirname(canvasPkg);
addDir(canvasRoot, "node_modules/@napi-rs/canvas");
const canvasReq = createRequire(canvasPkg);
const canvasLinux = path.dirname(canvasReq.resolve("@napi-rs/canvas-linux-x64-gnu/package.json"));
addDir(canvasLinux, "node_modules/@napi-rs/canvas-linux-x64-gnu");

const zipPath = path.join(outDir, "worker.zip");
await new Promise<void>((resolve, reject) => {
  zip
    .generateNodeStream({
      type: "nodebuffer",
      streamFiles: true,
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    })
    .pipe(fs.createWriteStream(zipPath))
    .on("finish", resolve)
    .on("error", reject);
});

const mb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
console.log(`Built ${zipPath} (${mb} MiB)`);
