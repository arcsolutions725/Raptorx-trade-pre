// Lets `node --test` load the app's TypeScript modules directly (Node strips
// the types): maps the "@/..." alias to src/ and resolves extensionless
// imports to .ts files, the way the Next.js bundler does.
// Usage: node --import ./scripts/test-hooks.mjs --test "src/**/*.test.mjs"
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const SRC = ${JSON.stringify(new URL("../src/", import.meta.url).href)};
function candidates(url) {
  const path = fileURLToPath(url);
  return [path, path + ".ts", path + ".tsx", path + "/index.ts"];
}
export async function resolve(specifier, context, next) {
  let url = null;
  if (specifier.startsWith("@/")) url = new URL(specifier.slice(2), SRC).href;
  else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    url = new URL(specifier, context.parentURL).href;
  }
  if (url) {
    for (const c of candidates(url)) {
      if (existsSync(c) && !c.endsWith("/") && /\\.(ts|tsx|mjs|js|json)$/.test(c)) {
        return { url: pathToFileURL(c).href, shortCircuit: true };
      }
    }
  }
  try {
    return await next(specifier, context);
  } catch (err) {
    // Packages without an "exports" map (e.g. next/server) need the .js file name in ESM.
    if (/^[a-z@][^:]*\\/[^.]+$/i.test(specifier)) return next(specifier + ".js", context);
    throw err;
  }
}
`),
);
