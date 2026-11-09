// Bundles the model's Web Worker into public/ml.worker.js (run by predev/prebuild; see src/lib/ml/ml-client.ts).
// Next inlines NEXT_PUBLIC_* into the page bundle; the worker gets the same value here, or it would read `process`,
// which does not exist in a worker, fail to load and leave the model running inline.
import { build } from "esbuild";

await build({
  entryPoints: ["src/lib/ml/ml.worker.ts"],
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  outfile: "public/ml.worker.js",
  define: { "process.env.NEXT_PUBLIC_ML_CHAMPION": JSON.stringify(process.env.NEXT_PUBLIC_ML_CHAMPION ?? "") },
  logLevel: "info",
});
