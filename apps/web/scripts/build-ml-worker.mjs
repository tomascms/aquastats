// Bundles the model's Web Worker into public/ml.worker.js (run by predev/prebuild; see src/lib/ml/ml-client.ts).
// The worker must not read `process` (it does not exist in a worker): a NEXT_PUBLIC_* it needs goes in `define` here.
import { build } from "esbuild";

await build({
  entryPoints: ["src/lib/ml/ml.worker.ts"],
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  outfile: "public/ml.worker.js",
  logLevel: "info",
});
