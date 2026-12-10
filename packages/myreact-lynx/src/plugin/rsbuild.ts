/* eslint-disable max-lines */
/**
 * @packageDocumentation
 *
 * A rsbuild / rspeedy plugin that integrates MyReact with Lynx's dual-thread
 * architecture (Background Thread renderer + Main Thread PAPI executor).
 *
 * @example
 * ```ts
 * // lynx.config.ts
 * import { defineConfig } from '@lynx-js/rspeedy'
 * import { pluginMyReactLynx } from '@my-react/react-lynx/plugin'
 *
 * export default defineConfig({
 *   plugins: [
 *     pluginMyReactLynx({
 *       // optional: extra npm packages with untransformed worklets
 *       // includeWorkletPackages: ['@acme/worklet-lib'],
 *     }),
 *   ],
 * })
 * ```
 */

import { ChunkLoadingWebpackPlugin } from "@lynx-js/chunk-loading-webpack-plugin";
import { createRequire } from "node:module";
import nodePath from "node:path";

import { applyCSS } from "./apply/css.js";
import { applyEntry } from "./apply/entry.js";
import { applyRefresh } from "./apply/refresh.js";
import { applyBackgroundOnly } from "./background-only.js";
import { LAYERS } from "./layers.js";
import { applyThreadDefines } from "./thread-defines.js";

import type { RsbuildPlugin } from "@rsbuild/core";

export { LAYERS };

/**
 * Options for {@link pluginMyReactLynx}.
 * @public
 */
export interface PluginMyReactLynxOptions {
  /**
   * Whether to enable CSS selector support in the Lynx template.
   * When enabled, CSS from imported CSS files will be compiled into
   * the Lynx bundle and applied via class selectors.
   * @defaultValue true
   */
  enableCSSSelector?: boolean;

  /**
   * Whether to enable CSS inheritance in the Lynx engine.
   * When enabled, CSS property values (including CSS custom properties /
   * variables) cascade from parent elements to children.
   * @defaultValue false
   */
  enableCSSInheritance?: boolean;

  /**
   * A list of additional CSS properties to inherit beyond the engine defaults.
   * Only effective when {@link enableCSSInheritance} is `true`.
   * @defaultValue undefined
   */
  customCSSInheritanceList?: string[];

  /**
   * Whether to enable CSS custom properties (variables) in inline styles.
   * When enabled, setting `--*` properties via style bindings will be
   * recognized by the Lynx engine at runtime.
   * @defaultValue false
   */
  enableCSSInlineVariables?: boolean;

  /**
   * Whether to place debug info outside the template bundle.
   * Reduces template size in dev builds.
   * @defaultValue true
   */
  debugInfoOutside?: boolean;

  /**
   * Whether to automatically append `'px'` to numeric style values
   * (e.g. `fontSize: 24` → `'24px'`). Dimensionless properties like
   * `flex`, `opacity`, and `zIndex` are never converted.
   *
   * @defaultValue true
   */
  autoPixelUnit?: boolean;

  /**
   * Whether to enable React compatibility aliases.
   * When enabled, imports from `react`, `react-dom`, etc. will be
   * aliased to `@my-react/react`, `@my-react/react-dom`, etc.
   * This allows existing React code to work with MyReact.
   *
   * @defaultValue true
   */
  enableReactAlias?: boolean;

  /**
   * Whether to enable React Refresh (Hot Module Replacement) for components.
   * When enabled, component changes will be hot-reloaded without losing state.
   *
   * This is automatically enabled in development mode unless explicitly disabled.
   *
   * @defaultValue true (in development mode)
   */
  reactRefresh?: boolean;

  reactDevTool?:
    | {
        // default url is: ws://localhost:3002/ws
        // SEE https://github.com/MrWangJustToDo/myreact-devtools websocket mode to known more detail
        // https://github.com/MrWangJustToDo/myreact-devtools/blob/main/chrome/server.mjs
        // https://github.com/MrWangJustToDo/myreact-devtools/blob/main/chrome/src/hooks/useWebSocketDev.ts
        wsUrl?: string;
      }
    | boolean;

  /**
   * Minimum Lynx Engine version required for the app bundle to function properly.
   * Passed to `LynxTemplatePlugin` and `RuntimeWrapperWebpackPlugin`.
   *
   * @defaultValue `'3.2'`
   */
  engineVersion?: string;

  /**
   * Extra npm packages that ship untransformed `'main thread'` worklets and
   * must run through the BG/MT worklet loaders (merged onto the defaults
   * `@lynx-js/gesture-runtime` and `@lynx-js/motion`).
   *
   * App code should import these packages directly so MT registration stitches
   * stay on the main-thread graph.
   *
   * @defaultValue `[]`
   */
  includeWorkletPackages?: string[];

  /**
   * Instant First-Frame Rendering (Vue-style true mount).
   * When enabled, Main Thread `renderPage` sync-mounts the app before Background
   * starts. Increases Main Thread bundle size. Prefer sync initial data; gate
   * network with `isIfrMainThread()`.
   *
   * Default off. Element Templates are not included (separate follow-up).
   *
   * @defaultValue false
   */
  enableIFR?: boolean;

  /**
   * List-item content recycle (experimental, opt-in).
   * Defer <list-item> descendant content to componentAtIndex and reuse
   * materialized cells on scroll-back, instead of eagerly creating every cell.
   *
   * NOTE: opt-in because deferred first-screen list rendering is not yet
   * validated against IFR / all native list configs. Not compatible with the
   * eager IFR list mount path. Mutually exclusive with `enableIFR` (plugin throws if both are true).
   *
   * @defaultValue false
   */
  listRecycle?: boolean;
}

const PLUGIN_NAME = "lynx:myreact";

/**
 * React → MyReact alias mappings.
 * These allow existing React code to work with MyReact without modification.
 *
 * Note: We alias `react` to `@my-react/react-lynx` so users get Lynx-specific
 * APIs (useInitData, etc.) when importing from 'react'. However, we do NOT
 * alias `@my-react/react` to avoid circular imports since @my-react/react-lynx
 * internally imports from @my-react/react.
 *
 * Note: We use `$` suffix for exact matching to avoid accidentally aliasing
 * other packages like `@lynx-js/react`. The `$` means "end of string" in
 * rspack/webpack alias matching.
 *
 * The *values* are resolved to absolute file paths (see {@link resolveAliasTarget})
 * instead of bare package specifiers. A bare package name would be re-resolved by
 * the bundler from the file that imports `@lynx-js/react` / `react` — and for
 * prebuilt or workspace packages (e.g. files under `node_modules/.pnpm` or a
 * monorepo `packages` directory) that issuer cannot always reach `@my-react`,
 * which produces:
 *
 *   Cannot find module '@lynx-js/react' for matched aliased key '@lynx-js/react'
 */
const REACT_ALIASES_SOURCE: Record<string, string> = {
  react$: "@my-react/react",
  "@lynx-js/react$": "@my-react/react-lynx",
  "@lynx-js/react/compat$": "@my-react/react-lynx/compat",
  "@lynx-js/react/jsx-runtime": "@my-react/react-lynx/jsx-runtime",
  "@lynx-js/react/jsx-dev-runtime": "@my-react/react-lynx/jsx-dev-runtime",
  "react-dom$": "@my-react/react-dom",
  "react-dom/server$": "@my-react/react-dom/server",
  "react-dom/client$": "@my-react/react-dom/client",
  "react/jsx-runtime$": "@my-react/react-lynx/jsx-runtime",
  "react/jsx-dev-runtime$": "@my-react/react-lynx/jsx-dev-runtime",
};

/** Known file layout of each `@my-react/*` package, keyed by package name. */
const REACT_ALIAS_FILE_LAYOUT: Record<string, Record<string, string>> = {
  "@my-react/react": {
    ".": "index.js",
    "./jsx-runtime": "jsx-runtime.js",
    "./jsx-dev-runtime": "jsx-dev-runtime.js",
  },
  "@my-react/react-lynx": {
    ".": "dist/background/index.js",
    "./compat": "dist/compat.js",
    "./jsx-runtime": "jsx-runtime.js",
    "./jsx-dev-runtime": "jsx-dev-runtime.js",
    "./mt": "dist/main-thread/index.js",
  },
  "@my-react/react-dom": {
    ".": "index.js",
    "./client": "client.js",
    "./server": "server.js",
  },
};

/**
 * Locate the absolute directory of a `@my-react/*` package using the plugin's own
 * install location (`createRequire(import.meta.url)`), so the result never depends
 * on the node_modules layout of whichever file happens to import the aliased name.
 */
function resolvePackageDir(pkgName: string): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    return nodePath.dirname(require.resolve(`${pkgName}/package.json`));
  } catch {
    return undefined;
  }
}

/**
 * Split a package specifier into `[packageName, subpath]` where `subpath` is
 * `"."` for the package root, or a relative path like `"./jsx-runtime"`.
 * Handles scoped packages (`@scope/name/...`) whose name contains a slash.
 */
function splitPackageSpecifier(specifier: string): [string, string] {
  const isScoped = specifier.startsWith("@");
  const firstSlash = specifier.indexOf("/");
  if (isScoped) {
    // For `@scope/name` the package name is `@scope/name`; the subpath starts
    // after the *second* slash.
    const secondSlash = specifier.indexOf("/", firstSlash + 1);
    if (secondSlash === -1) return [specifier, "."];
    return [specifier.slice(0, secondSlash), `./${specifier.slice(secondSlash + 1)}`];
  }
  if (firstSlash === -1) return [specifier, "."];
  return [specifier.slice(0, firstSlash), `./${specifier.slice(firstSlash + 1)}`];
}

/**
 * Turn a bare package specifier (e.g. `@my-react/react-lynx/jsx-runtime`) into an
 * absolute file path. Falls back to the bare specifier when the package cannot be
 * located from the plugin's install location.
 */
function resolveAliasTarget(specifier: string): string {
  const [pkgName, subpath] = splitPackageSpecifier(specifier);
  const dir = resolvePackageDir(pkgName);
  const relativeFile = dir ? REACT_ALIAS_FILE_LAYOUT[pkgName]?.[subpath] : undefined;
  return dir && relativeFile ? nodePath.join(dir, relativeFile) : specifier;
}

/** Build the resolved (absolute path) React → MyReact alias map. */
function resolveReactAliases(): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const [from, to] of Object.entries(REACT_ALIASES_SOURCE)) {
    aliases[from] = resolveAliasTarget(to);
  }
  return aliases;
}

/**
 * Create rsbuild / rspeedy plugin for MyReact-Lynx dual-thread rendering.
 *
 * @public
 */
export function pluginMyReactLynx(options: PluginMyReactLynxOptions = {}): RsbuildPlugin {
  const {
    enableCSSSelector = true,
    enableCSSInheritance = false,
    customCSSInheritanceList,
    enableCSSInlineVariables = false,
    debugInfoOutside = true,
    autoPixelUnit = true,
    enableReactAlias = true,
    reactRefresh = true,
    reactDevTool = false,
    engineVersion = "3.2",
    includeWorkletPackages,
    enableIFR = false,
    listRecycle = false,
  } = options;

  if (enableIFR && listRecycle) {
    throw new Error(
      "[@my-react/react-lynx] `listRecycle` is incompatible with `enableIFR`. " +
        "Deferred list-item content breaks IFR first-screen paint and hydrate matching. " +
        "Disable one of them."
    );
  }

  const reactAliases = enableReactAlias ? resolveReactAliases() : undefined;
  const reactLynxDir = resolvePackageDir("@my-react/react-lynx");
  const lynxReactInternalAlias = reactLynxDir
    ? nodePath.join(reactLynxDir, "dist/shims/lynx-react-internal.js")
    : "@my-react/react-lynx/shims/lynx-react-internal";

  return {
    name: PLUGIN_NAME,
    // Must run after lynx core plugins
    pre: ["lynx:rsbuild:plugin-api", "lynx:rsbuild:config"],

    setup(api) {
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) => {
        // By default, Rsbuild does not compile JavaScript files under
        // node_modules via SWC. Many npm packages ship ES2021+ syntax
        // which the Lynx JS engine does not support. Compile all JS files.
        //
        // Also include @lynx-js/* packages which ship .jsx files that need
        // JSX compilation (rsbuild doesn't compile .jsx from node_modules by default).
        const userConfig = api.getRsbuildConfig("original");
        if (typeof userConfig.source?.include === "undefined") {
          config = mergeRsbuildConfig(config, {
            source: {
              include: [
                /\.(?:js|mjs|cjs)$/,
                // Include @lynx-js packages for JSX compilation
                /@lynx-js[\\/]/,
              ],
            },
          });
        }

        // Check if React Refresh should be enabled
        const isDev = process.env.NODE_ENV !== "production";
        const enableRefresh = isDev && reactRefresh;
        const profileEnv = process.env.REACT_PROFILE;
        const enableProfile = profileEnv === undefined ? isDev : profileEnv !== "false";

        return mergeRsbuildConfig(config, {
          source: {
            define: {
              __DEV__: "process.env.NODE_ENV !== 'production'",
              __PROFILE__: JSON.stringify(enableProfile),
              __ALOG__: JSON.stringify(process.env.REACT_ALOG === "true"),
              __ALOG_ELEMENT_API__: JSON.stringify(process.env.REACT_ALOG_ELEMENT_API === "true"),
              __EXTRACT_STR__: "false",
              __FIRST_SCREEN_SYNC_TIMING__: JSON.stringify("immediately"),
              __GLOBAL_PROPS_MODE__: JSON.stringify("event"),
              __ENABLE_SSR__: "false",
              __DISABLE_CREATE_SELECTOR_QUERY_INCOMPATIBLE_WARNING__: "false",
              __REACT_DEVTOOL__: JSON.stringify(isDev || Boolean(process.env.REACT_DEVTOOL)),
              __HMR__: enableRefresh,
              __DEVTOOL__: typeof reactDevTool === "boolean" ? reactDevTool : JSON.stringify(reactDevTool),
              __MY_REACT_LYNX_AUTO_PIXEL_UNIT__: JSON.stringify(autoPixelUnit),
              __MY_REACT_LYNX_IFR__: JSON.stringify(enableIFR),
              __MY_REACT_LYNX_LIST_RECYCLE__: JSON.stringify(listRecycle),
            },
          },
          tools: {
            rspack: {
              output: {
                iife: false,
              },
            },
            swc: {
              // Do NOT set `jsc.target` — Rspeedy owns the SWC target via `env`
              // (mutually exclusive with jsc.target). Compilation level comes from
              // `@lynx-js/rspeedy`'s target plugin (es2017 + env.include transforms).
              jsc: {
                transform: {
                  react: {
                    // Use automatic JSX runtime (jsx/jsxs from react/jsx-runtime)
                    runtime: "automatic",
                    // Import from @my-react/react-lynx instead of react
                    importSource: "@my-react/react-lynx",

                    // Allow JSX namespace syntax for Lynx-specific attributes
                    // e.g., main-thread:bindmouseclick, main-thread:bindtap
                    throwIfNamespace: false,

                    // enable react refresh transform, we need provider global function
                    refresh: enableRefresh,

                    development: isDev,
                  },
                },
              },
            },
          },
        });
      });

      api.modifyBundlerChain((chain, { environment }) => {
        // Resolve alias for @my-react/react-lynx internal paths
        // This ensures the runtime files resolve correctly in pnpm workspaces
        chain.resolve.alias.set("@my-react/react-lynx", "@my-react/react-lynx");

        // Compile .jsx files from @lynx-js/* UI packages.
        // These packages ship uncompiled JSX that needs transformation.
        // Use @lynx-js/react as importSource since these are ReactLynx components.
        chain.module
          .rule("lynx-js-jsx")
          .test(/\.jsx$/)
          .include.add(/@lynx-js[\\/]/)
          .end()
          .use("swc-jsx")
          .loader("builtin:swc-loader")
          .options({
            // Target is derived from Rspack `target` (set by Rspeedy), so omit jsc.target.
            jsc: {
              parser: {
                syntax: "ecmascript",
                jsx: true,
              },
              transform: {
                react: {
                  runtime: "automatic",
                  importSource: "@lynx-js/react",
                  // Allow JSX namespace syntax like main-thread:ref
                  throwIfNamespace: false,
                },
              },
            },
          })
          .end();

        // Redirect @lynx-js/react/internal to our shim which provides
        // MyReact-compatible implementations of loadLazyBundle etc.
        // Use an absolute path (from the plugin's own install location) so the
        // shim resolves even when the issuing file cannot reach `@my-react/*`.
        chain.resolve.alias.set("@lynx-js/react/internal$", lynxReactInternalAlias);

        // Apply React → MyReact aliases if enabled
        // This allows existing React code to work with MyReact
        if (reactAliases) {
          for (const [from, to] of Object.entries(reactAliases)) {
            chain.resolve.alias.set(from, to);
          }
        }

        // Configure chunk loading based on environment
        // The 'lynx' environment needs special chunk loading, 'web' uses default
        const isLynxEnv = environment.name === "lynx" || environment.name.startsWith("lynx-");

        if (isLynxEnv) {
          // Configure Lynx-specific chunk loading mechanism
          // This is required for dynamic imports (React.lazy, import()) to work
          // in the Lynx native environment
          chain.plugin("lynx:chunk-loading").use(ChunkLoadingWebpackPlugin).end();

          // Set output format for Lynx compatibility
          chain.output.chunkLoading("lynx" as "import").chunkFormat("commonjs");
        } else {
          // For web environment (web simulator), use standard chunk loading
          // which works with web workers
          chain.output.chunkFormat("commonjs");
        }
      });

      applyCSS(api, {
        enableCSSSelector,
        enableCSSInvalidation: enableCSSSelector,
      });

      // Thread-defines must be registered before worklet loaders (both enforce:pre).
      // Webpack/Rspack applies later-registered pre loaders first on the source, so
      // worklets hash against unsubstituted `__BACKGROUND__`/`__MAIN_THREAD__` and
      // BG/MT `_wkltId`s stay aligned; defines still rewrite the macros afterward.
      applyThreadDefines(api);

      applyEntry(api, {
        enableCSSSelector,
        enableCSSInheritance,
        customCSSInheritanceList,
        enableCSSInlineVariables,
        debugInfoOutside,
        reactRefresh,
        engineVersion,
        includeWorkletPackages,
        enableIFR,
      });

      applyBackgroundOnly(api);

      if (reactRefresh) {
        applyRefresh(api);
      }
    },
  };
}
