/**
 * @file RSC Build Plugin
 * Multi-environment configuration and build orchestration for production builds
 */

import fs from "node:fs";
import path from "node:path";

import { workspaceCommonjsInclude } from "../../warning";

import type { RscPluginManager, AssetDeps } from "../manager";
import type { Environment, Plugin, UserConfig, ViteBuilder } from "vite";

export interface BuildPluginOptions {
  /** Entry points for each environment */
  entries?: {
    rsc?: string;
    ssr?: string;
    client?: string;
  };
  /** Custom output directories */
  outDirs?: {
    rsc?: string;
    ssr?: string;
    client?: string;
  };
  /** Whether to enable SSR environment (default: true) */
  enableSsr?: boolean;
}

/**
 * Default resolve conditions for RSC environment
 */
const RSC_CONDITIONS = ["react-server", "module", "node", "development|production", "import"];

/**
 * Patterns for packages that should be externalized in RSC/SSR builds
 * Only externalize @my-react packages (react/react-dom are aliased to @my-react)
 */
const EXTERNAL_PACKAGE_PATTERNS = [/^@my-react\/react($|\/)/, /^@my-react\/react-dom($|\/)/, /^@my-react\/react-server($|\/)/];

/**
 * Check if a module ID should be externalized
 */
function isExternalModule(id: string): boolean {
  return EXTERNAL_PACKAGE_PATTERNS.some((pattern) => pattern.test(id));
}

/**
 * Alias configuration to map react -> @my-react/react
 *
 * `@my-react/react/type` is a CJS re-export of the package (`module.exports = require(...)`).
 * Vite DEV ModuleRunner evaluates that file as ESM → `module is not defined`.
 * Build is fine (Rollup CJS interop). Alias to the main entry so SSR optimizeDeps covers it.
 */
const REACT_ALIASES = {
  react: "@my-react/react",
  "react/jsx-runtime": "@my-react/react/jsx-runtime",
  "react/jsx-dev-runtime": "@my-react/react/jsx-dev-runtime",
  "react-dom": "@my-react/react-dom",
  "react-dom/client": "@my-react/react-dom/client",
  "react-dom/server": "@my-react/react-dom/server",
  "@my-react/react/type": "@my-react/react",
  "@my-react/react-dom/type": "@my-react/react-dom",
};

/**
 * Packages that must be processed by Vite (not left as raw Node externals).
 * `@my-react/*` ships CJS `module.exports` entrypoints — ModuleRunner needs Vite
 * to transform them, otherwise DEV hits `module is not defined`.
 */
const SERVER_NO_EXTERNAL_PACKAGES = [
  "server-only",
  "client-only",
  "react",
  "react-dom",
  "@my-react/react",
  "@my-react/react-dom",
  "@my-react/react-server",
  "@my-react/react-jsx",
  "react-compiler-runtime",
  "rsc-html-stream",
];

/** Linked CJS packages must be prebundled for DEV SSR ModuleRunner. */
const SERVER_OPTIMIZE_DEPS_INCLUDE = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "@my-react/react",
  "@my-react/react/jsx-runtime",
  "@my-react/react/jsx-dev-runtime",
  "@my-react/react-dom",
  "@my-react/react-dom/client",
  "@my-react/react-dom/server",
  "@my-react/react-jsx",
  "@my-react/react-server",
  "react-compiler-runtime",
];

/**
 * Create the RSC build configuration plugin
 *
 * This plugin:
 * 1. Configures multi-environment builds (rsc, ssr, client)
 * 2. Sets up the buildApp hook for orchestrating the 5-step build
 * 3. Manages assets between environments
 * 4. Tracks client reference chunks for manifest generation
 */
export function createBuildPlugin(manager: RscPluginManager, options: BuildPluginOptions = {}): Plugin[] {
  const enableSsr = options.enableSsr !== false;

  return [
    {
      name: "vite:my-react-rsc-build-config",
      enforce: "pre",
      // Exposed through getRscApi({ plugins }) for integrations that need the manager.
      api: { manager },

      config(userConfig, { command }): UserConfig | null {
        const rscOutDir = options.outDirs?.rsc ?? "dist/rsc";
        const ssrOutDir = options.outDirs?.ssr ?? "dist/ssr";
        const clientOutDir = options.outDirs?.client ?? "dist/client";

        // Base environment configuration (applies to both dev and build)
        const baseConfig: UserConfig = {
          appType: userConfig.appType ?? "custom",

          // Top-level aliases apply to all environments
          resolve: {
            alias: REACT_ALIASES,
          },

          environments: {
            // RSC environment - runs server components with react-server condition
            rsc: {
              consumer: "server",
              resolve: {
                conditions: RSC_CONDITIONS,
                noExternal: SERVER_NO_EXTERNAL_PACKAGES,
              },
              optimizeDeps: {
                include: SERVER_OPTIMIZE_DEPS_INCLUDE,
              },
              ...(command === "build"
                ? {
                    build: {
                      outDir: rscOutDir,
                      copyPublicDir: false,
                      emitAssets: true,
                      rollupOptions: {
                        input: options.entries?.rsc ? { index: options.entries.rsc } : undefined,
                        external: isExternalModule,
                      },
                    },
                  }
                : {}),
            },

            // SSR environment - renders HTML from RSC stream
            ...(enableSsr
              ? {
                  ssr: {
                    consumer: "server",
                    resolve: {
                      noExternal: SERVER_NO_EXTERNAL_PACKAGES,
                    },
                    optimizeDeps: {
                      include: SERVER_OPTIMIZE_DEPS_INCLUDE,
                    },
                    ...(command === "build"
                      ? {
                          build: {
                            outDir: ssrOutDir,
                            copyPublicDir: false,
                            rollupOptions: {
                              input: options.entries?.ssr ? { index: options.entries.ssr } : undefined,
                              external: isExternalModule,
                            },
                          },
                        }
                      : {}),
                  },
                }
              : {}),

            // Client environment - browser bundle
            client: {
              ...(command === "build"
                ? {
                    build: {
                      outDir: clientOutDir,
                      // Workspace CJS entries resolve outside node_modules — expand include only.
                      commonjsOptions: {
                        include: workspaceCommonjsInclude,
                      },
                      rollupOptions: {
                        input: options.entries?.client ? { index: options.entries.client } : undefined,
                      },
                    },
                  }
                : {}),
            },
          },
        };

        // Add build orchestration only for build command
        if (command === "build") {
          baseConfig.builder = {
            sharedPlugins: true,
            sharedConfigBuild: true,
            async buildApp(builder) {
              await orchestrateBuild(builder, manager, { enableSsr });
            },
          };
        }

        return baseConfig;
      },

      configResolved(config) {
        manager.config = config;

        // Ensure outDir is fully resolved
        for (const env of Object.values(config.environments ?? {})) {
          if (env?.build?.outDir) {
            env.build.outDir = path.resolve(config.root, env.build.outDir);
          }
        }
      },
    },
    // Chunk tracking plugin - tracks which chunks contain which client references
    {
      name: "vite:my-react-rsc-chunk-tracker",
      apply: "build",

      generateBundle(_, bundle) {
        if (manager.isScanBuild) return;
        const envName = this.environment?.name;
        if (envName) {
          manager.bundles[envName] = { ...bundle };
        }
      },
    },
  ];
}

/**
 * Orchestrate the multi-phase RSC build
 *
 * Build order with SSR (5 steps):
 * 1. RSC scan - discover "use client" boundaries
 * 2. SSR scan - discover "use server" boundaries
 * 3. RSC real - build server components
 * 4. Client - build client bundle with tree-shaking
 * 5. SSR real - final SSR build with complete manifests
 *
 * Build order without SSR (4 steps):
 * 1. RSC scan - discover "use client" boundaries
 * 2. Client scan - discover "use server" boundaries
 * 3. RSC real - build server components
 * 4. Client real - build client bundle
 */
async function orchestrateBuild(builder: ViteBuilder, manager: RscPluginManager, options: { enableSsr: boolean }): Promise<void> {
  const { enableSsr } = options;
  const logger = builder.config.logger;

  const logStep = (msg: string) => {
    logger.info(`\x1b[34m${msg}\x1b[0m`);
  };

  const rscEnv = builder.environments.rsc;
  const clientEnv = builder.environments.client;
  const ssrEnv = enableSsr ? builder.environments.ssr : undefined;

  if (!rscEnv) {
    throw new Error("[@my-react/react-vite] RSC environment not configured");
  }
  if (!clientEnv) {
    throw new Error("[@my-react/react-vite] Client environment not configured");
  }

  // Handle RSC outDir potentially being inside SSR outDir
  const rscOutDir = rscEnv.config.build.outDir;
  const ssrOutDir = ssrEnv?.config.build.outDir ?? "";
  const rscInsideSsr = ssrEnv && path.normalize(rscOutDir).startsWith(path.normalize(ssrOutDir) + path.sep);

  const tempRscOutDir = path.join(builder.config.root, "node_modules", ".my-react-rsc-temp", "rsc");

  if (enableSsr && ssrEnv) {
    // 5-step build with SSR
    manager.isScanBuild = true;
    rscEnv.config.build.write = false;
    ssrEnv.config.build.write = false;

    logStep("[1/5] Analyzing client references (RSC scan)...");
    await builder.build(rscEnv);

    logStep("[2/5] Analyzing server references (SSR scan)...");
    await builder.build(ssrEnv);

    manager.isScanBuild = false;
    rscEnv.config.build.write = true;
    ssrEnv.config.build.write = true;

    // After scan builds, inject server action modules as additional RSC entries
    // This ensures server actions are bundled and registerServerReference calls are executed
    injectServerActionEntries(rscEnv, manager, builder.config.root);

    manager.stabilize();

    // Client first: the RSC/SSR virtual Document needs the app entry chunk URL
    // and CSS list from `manager.bundles.client` at bundle time.
    logStep("[3/5] Building client environment...");
    await builder.build(clientEnv);

    logStep("[4/5] Building RSC environment...");
    await builder.build(rscEnv);

    // Evacuate RSC output if inside SSR dir
    if (rscInsideSsr) {
      if (fs.existsSync(tempRscOutDir)) {
        fs.rmSync(tempRscOutDir, { recursive: true });
      }
      fs.mkdirSync(path.dirname(tempRscOutDir), { recursive: true });
      if (fs.existsSync(rscOutDir)) {
        fs.renameSync(rscOutDir, tempRscOutDir);
      }
    }

    logStep("[5/5] Building SSR environment...");
    await builder.build(ssrEnv);

    // Restore RSC output
    if (rscInsideSsr && fs.existsSync(tempRscOutDir)) {
      if (fs.existsSync(rscOutDir)) {
        fs.rmSync(rscOutDir, { recursive: true });
      }
      fs.mkdirSync(path.dirname(rscOutDir), { recursive: true });
      fs.renameSync(tempRscOutDir, rscOutDir);
    }

    manager.writeAssetsManifest(["ssr", "rsc"]);
  } else {
    // 4-step build without SSR
    manager.isScanBuild = true;
    rscEnv.config.build.write = false;
    clientEnv.config.build.write = false;

    logStep("[1/4] Analyzing client references (RSC scan)...");
    await builder.build(rscEnv);

    logStep("[2/4] Analyzing server references (Client scan)...");
    await builder.build(clientEnv);

    manager.isScanBuild = false;
    rscEnv.config.build.write = true;
    clientEnv.config.build.write = true;

    // Same as SSR path: ensure "use server" modules are RSC entries so they register at runtime
    injectServerActionEntries(rscEnv, manager, builder.config.root);

    manager.stabilize();

    // No-SSR: build the client first so the RSC handler can read the app entry
    // chunk URL / CSS list from `manager.bundles.client` at bundle time.
    logStep("[3/4] Building client environment...");
    await builder.build(clientEnv);

    logStep("[4/4] Building RSC environment...");
    await builder.build(rscEnv);

    manager.writeAssetsManifest(["rsc"]);
  }
}

/**
 * Add discovered "use server" modules as extra RSC rollup inputs.
 */
function injectServerActionEntries(rscEnv: Environment, manager: RscPluginManager, root: string): void {
  const serverActionModules = Object.keys(manager.serverReferenceMetaMap);
  if (serverActionModules.length === 0) {
    return;
  }

  const existingInput = rscEnv.config.build.rollupOptions?.input;
  const currentInputs: Record<string, string> = {};

  if (typeof existingInput === "string") {
    currentInputs["index"] = existingInput;
  } else if (Array.isArray(existingInput)) {
    existingInput.forEach((input, i) => {
      currentInputs[`entry${i}`] = input;
    });
  } else if (existingInput && typeof existingInput === "object") {
    Object.assign(currentInputs, existingInput);
  }

  serverActionModules.forEach((moduleId, i) => {
    const relativePath = moduleId.startsWith("/") ? `.${moduleId}` : moduleId;
    currentInputs[`__server_action_${i}`] = path.resolve(root, relativePath);
  });

  rscEnv.config.build.rollupOptions = {
    ...rscEnv.config.build.rollupOptions,
    input: currentInputs,
  };
}

/**
 * Collect asset dependencies from a bundle
 */
export function collectAssetDeps(
  bundle: Record<string, { type: string; fileName: string; viteMetadata?: { importedCss?: Set<string>; importedAssets?: Set<string> } }>
): Record<string, { deps: AssetDeps }> {
  const result: Record<string, { deps: AssetDeps }> = {};

  for (const [chunkId, output] of Object.entries(bundle)) {
    if (output.type !== "chunk") continue;

    const css = [...(output.viteMetadata?.importedCss ?? [])];
    const js = [output.fileName];

    result[chunkId] = {
      deps: { js, css },
    };
  }

  return result;
}

/**
 * Convert asset deps to URLs with base path
 */
export function assetsURLOfDeps(deps: AssetDeps, base: string): AssetDeps {
  return {
    js: deps.js.map((p) => `${base}${p}`),
    css: deps.css.map((p) => `${base}${p}`),
  };
}
