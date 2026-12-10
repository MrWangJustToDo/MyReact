/**
 * Node loader that aliases `ink` and `react` to MyReact, mirroring the webpack
 * config used by ui/ssr-example (build/scripts/config.ts:49-52):
 *   react -> @my-react/react
 *   ink   -> @my-react/react-terminal
 *
 * This lets packages built for Ink (e.g. ink-stream-markdown) run against the
 * MyReact terminal renderer in a plain Node process, without a bundler.
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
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
};

// Not hoisted to the workspace root; installed for ui/ssr-example. The
// ui/ssr-example symlink can disappear after a partial install, so fall back to
// the pnpm virtual store instead of requiring `pnpm install`.
const resolveInkStreamMarkdown = () => {
  const candidates = [resolvePath(ROOT, "ui/ssr-example/node_modules/ink-stream-markdown/dist/index.mjs")];
  const pnpmDir = resolvePath(ROOT, "node_modules/.pnpm");

  if (existsSync(pnpmDir)) {
    for (const name of readdirSync(pnpmDir)) {
      if (name.startsWith("ink-stream-markdown@")) {
        candidates.push(resolvePath(pnpmDir, name, "node_modules/ink-stream-markdown/dist/index.mjs"));
      }
    }
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return realpathSync(candidate);
  }

  return undefined;
};

let inkStreamMarkdown;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "ink-stream-markdown") {
    inkStreamMarkdown ??= resolveInkStreamMarkdown();
    if (!inkStreamMarkdown) {
      throw new Error("[bench] ink-stream-markdown not found in ui/ssr-example/node_modules or node_modules/.pnpm; run `pnpm install`");
    }
    return { url: pathToFileURL(inkStreamMarkdown).href, shortCircuit: true };
  }

  const target = aliases[specifier];
  if (target) {
    return { url: pathToFileURL(target).href, shortCircuit: true };
  }

  return nextResolve(specifier, context);
}
