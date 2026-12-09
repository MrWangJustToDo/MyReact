/**
 * Node loader that aliases `ink` and `react` to MyReact, mirroring the webpack
 * config used by ui/ssr-example (build/scripts/config.ts:49-52):
 *   react -> @my-react/react
 *   ink   -> @my-react/react-terminal
 *
 * This lets packages built for Ink (e.g. ink-stream-markdown) run against the
 * MyReact terminal renderer in a plain Node process, without a bundler.
 */
import { realpathSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = new URL("../../../", import.meta.url).pathname;

// realpath so a symlinked package resolves its own deps from the pnpm store.
const alias = (relative) => realpathSync(resolvePath(ROOT, relative));

const aliases = {
  ink: alias("packages/myreact-terminal/index.mjs"),
  react: alias("packages/myreact/index.js"),
  "react/jsx-runtime": alias("packages/myreact/jsx-runtime.js"),
  "react/jsx-dev-runtime": alias("packages/myreact/jsx-runtime.js"),
  // Not hoisted to the workspace root; installed for ui/ssr-example.
  "ink-stream-markdown": alias("ui/ssr-example/node_modules/ink-stream-markdown/dist/index.mjs"),
};

export async function resolve(specifier, context, nextResolve) {
  const target = aliases[specifier];
  if (target) {
    return { url: pathToFileURL(target).href, shortCircuit: true };
  }

  return nextResolve(specifier, context);
}
