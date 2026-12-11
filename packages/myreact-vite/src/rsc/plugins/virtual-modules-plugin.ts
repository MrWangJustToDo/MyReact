/**
 * @file RSC Virtual Modules Plugin
 * Provides virtual modules for client references and assets manifest
 */

import fs from "node:fs";
import path from "node:path";

import { withRscSsrOriginalQuery } from "../utils/rsc-original";

import type { RscPluginManager } from "../manager";
import type { Plugin, Rollup } from "vite";

/**
 * Virtual module IDs
 */
export const VIRTUAL_CLIENT_REFERENCES = "virtual:my-react-rsc/client-references";
export const VIRTUAL_CLIENT_REFERENCES_SSR = "virtual:my-react-rsc/client-references-ssr";
export const VIRTUAL_CLIENT_RUNTIME = "virtual:my-react-rsc/client";
export const VIRTUAL_SSR_RUNTIME = "virtual:my-react-rsc/ssr";
export const VIRTUAL_SERVER_RUNTIME = "virtual:my-react-rsc/server";
export const VIRTUAL_CLIENT_ENTRY = "virtual:my-react-rsc/client-entry";
export const VIRTUAL_CSS = "virtual:my-react-rsc/css";
export const VIRTUAL_SERVER_ACTIONS_INIT = "virtual:my-react-rsc/server-actions-init";
export const VIRTUAL_ASSETS_MANIFEST = "virtual:my-react-rsc/assets-manifest";
export const VIRTUAL_SERVER_REFERENCES = "virtual:my-react-rsc/server-references";
export const VIRTUAL_ENTRY_BROWSER = "virtual:my-react-rsc/entry-browser";
export const VIRTUAL_RSC_CONFIG = "virtual:my-react-rsc/config";

/**
 * Resolved virtual module prefix
 */
const RESOLVED_PREFIX = "\0";

/**
 * Create the virtual modules plugin
 *
 * Provides these virtual modules:
 * - virtual:my-react-rsc/client-references - Entry importing all client components
 * - virtual:my-react-rsc/client-references/group/{name} - Grouped client components
 * - virtual:my-react-rsc/assets-manifest - Client asset manifest for SSR
 * - virtual:my-react-rsc/server-references - Server action references
 */
export function createVirtualModulesPlugin(manager: RscPluginManager): Plugin {
  return {
    name: "vite:my-react-rsc-virtual-modules",
    enforce: "pre",

    resolveId(source) {
      // Client references entry
      if (source === VIRTUAL_CLIENT_REFERENCES) {
        return RESOLVED_PREFIX + VIRTUAL_CLIENT_REFERENCES;
      }

      if (source === VIRTUAL_CLIENT_REFERENCES_SSR) {
        return RESOLVED_PREFIX + VIRTUAL_CLIENT_REFERENCES_SSR;
      }

      // Runtime adapters: bind the generated client-reference map to the
      // @my-react/react-server runtime. These are framework-owned modules so the
      // example never hand-writes module loaders / manifests.
      if (source === VIRTUAL_CLIENT_RUNTIME || source === VIRTUAL_SSR_RUNTIME || source === VIRTUAL_SERVER_RUNTIME) {
        return RESOLVED_PREFIX + source;
      }

      // Client entry URL / CSS URL list used by the server-side Document.
      if (source === VIRTUAL_CLIENT_ENTRY || source === VIRTUAL_CSS) {
        return RESOLVED_PREFIX + source;
      }

      // Server actions init - imports all server action modules to register them
      if (source === VIRTUAL_SERVER_ACTIONS_INIT) {
        return RESOLVED_PREFIX + VIRTUAL_SERVER_ACTIONS_INIT;
      }

      // Assets manifest
      if (source === VIRTUAL_ASSETS_MANIFEST) {
        // In build mode, mark as external to be replaced by actual manifest file
        if (this.environment?.mode === "build") {
          return { id: source, external: true };
        }
        return RESOLVED_PREFIX + VIRTUAL_ASSETS_MANIFEST;
      }

      // Server references
      if (source === VIRTUAL_SERVER_REFERENCES) {
        return RESOLVED_PREFIX + VIRTUAL_SERVER_REFERENCES;
      }

      // Browser entry wrapper
      if (source === VIRTUAL_ENTRY_BROWSER) {
        return RESOLVED_PREFIX + VIRTUAL_ENTRY_BROWSER;
      }

      // Server-side endpoint configuration
      if (source === VIRTUAL_RSC_CONFIG) {
        return RESOLVED_PREFIX + VIRTUAL_RSC_CONFIG;
      }

      return null;
    },

    load(id) {
      // Client references - imports all client modules
      if (id === RESOLVED_PREFIX + VIRTUAL_CLIENT_REFERENCES) {
        return generateClientReferencesModule(manager, false);
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_CLIENT_REFERENCES_SSR) {
        return generateClientReferencesModule(manager, true);
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_CLIENT_RUNTIME) {
        return generateClientRuntimeModule();
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_SSR_RUNTIME) {
        return generateSsrRuntimeModule();
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_SERVER_RUNTIME) {
        return generateServerRuntimeModule();
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_CLIENT_ENTRY) {
        return generateClientEntryModule(manager);
      }

      if (id === RESOLVED_PREFIX + VIRTUAL_CSS) {
        return generateCssModule(manager);
      }

      // Server actions init - imports all server action modules
      if (id === RESOLVED_PREFIX + VIRTUAL_SERVER_ACTIONS_INIT) {
        return generateServerActionsInitModule(manager);
      }

      // Assets manifest (dev mode)
      if (id === RESOLVED_PREFIX + VIRTUAL_ASSETS_MANIFEST) {
        return generateAssetsManifestModule(manager, this.environment?.name);
      }

      // Server references
      if (id === RESOLVED_PREFIX + VIRTUAL_SERVER_REFERENCES) {
        return generateServerReferencesModule(manager);
      }

      // Browser entry
      if (id === RESOLVED_PREFIX + VIRTUAL_ENTRY_BROWSER) {
        return generateBrowserEntryModule(manager);
      }

      // Server-side endpoint configuration
      if (id === RESOLVED_PREFIX + VIRTUAL_RSC_CONFIG) {
        return generateRscConfigModule(manager);
      }

      return null;
    },

    // Store every environment bundle. `client-entry` / `css` virtual modules and
    // the final client build need the client bundle; the RSC build may need the
    // CSS list of client-reference chunks.
    generateBundle(_, bundle) {
      const envName = this.environment?.name;
      if (envName) {
        manager.bundles[envName] = { ...bundle };
      }
    },
  };
}

/**
 * Generate the dynamic client-reference map.
 *
 * The key is the source module id — exactly what Flight puts in the client
 * reference metadata — and the value is a dynamic import. This replaces the
 * legacy static `import * as` + manifest/chunk-URL workaround.
 *
 * In dev SSR the `use client` transform proxies the module to the RSC graph, so
 * append the internal original query to load the real client implementation.
 */
function generateClientReferencesModule(manager: RscPluginManager, ssr: boolean): string {
  // Dev SSR needs the real module implementation; the transform proxies `use client`
  // modules in the SSR graph unless this internal query is present. Build SSR must
  // keep the plain specifier so Node can resolve the emitted chunk file.
  const useOriginalQuery = ssr && manager.config?.command === "serve";
  const entries = Object.keys(manager.clientReferenceMetaMap)
    .filter((moduleId) => manager.clientReferenceMetaMap[moduleId].exportNames.length > 0)
    .sort()
    .map((moduleId) => {
      const specifier = useOriginalQuery ? withRscSsrOriginalQuery(moduleId) : moduleId;
      return `  ${JSON.stringify(moduleId)}: () => import(${JSON.stringify(specifier)}),`;
    });

  if (entries.length === 0) {
    return "export default {};";
  }

  return `export default {
${entries.join("\n")}
};`;
}

/**
 * Framework-owned client runtime adapter. The example imports this instead of
 * hand-writing `createClientReferencesModuleLoader(clientReferences)`.
 */
function generateClientRuntimeModule(): string {
  return `import { createClientReferencesModuleLoader } from "@my-react/react-server/client";
import clientReferences from "virtual:my-react-rsc/client-references";

export const moduleLoader = createClientReferencesModuleLoader(clientReferences);
export * from "@my-react/react-server/client";
`;
}

/**
 * SSR runtime adapter: client-reference map loader + server runtime + the
 * client-entry URL / CSS list used by the server-side Document.
 */
function generateSsrRuntimeModule(): string {
  return `import { createClientReferencesModuleLoader } from "@my-react/react-server/client";
import clientReferences from "virtual:my-react-rsc/client-references-ssr";

export const moduleLoader = createClientReferencesModuleLoader(clientReferences);
export * from "@my-react/react-server/server";
export { getClientEntryUrl } from "virtual:my-react-rsc/client-entry";
export { getCss } from "virtual:my-react-rsc/css";
`;
}

/**
 * RSC runtime adapter: server runtime + the client-entry URL / CSS list.
 */
function generateServerRuntimeModule(): string {
  return `export * from "@my-react/react-server/server";
export { getClientEntryUrl } from "virtual:my-react-rsc/client-entry";
export { getCss } from "virtual:my-react-rsc/css";
`;
}

/** Build-time client entry URL (dev: source URL; build: app entry chunk). */
function generateClientEntryModule(manager: RscPluginManager): string {
  const base = getBase(manager);
  let url = "";

  if (manager.config?.command === "serve") {
    const entry = manager.entries.client;
    if (entry) {
      const normalized = entry.replace(/^\.\//, "/").replace(/^(?!\/)/, "/");
      url = `${base}${normalized}`;
    }
  } else {
    const chunk = findAppEntryChunk(manager.bundles.client ?? {});
    if (chunk) {
      url = `${base}/${chunk.fileName}`;
    }
  }

  return `export const getClientEntryUrl = () => ${JSON.stringify(url)};\nexport default getClientEntryUrl;\n`;
}

/** CSS links for the server-side Document. */
function generateCssModule(manager: RscPluginManager): string {
  const base = getBase(manager);
  const css = new Set<string>();

  if (manager.config?.command === "serve") {
    if (fs.existsSync(path.join(manager.config.root, "src/index.css"))) {
      css.add(`${base}/src/index.css`);
    }
  } else {
    for (const bundle of Object.values(manager.bundles)) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        const importedCss = (output as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata?.importedCss;
        for (const file of importedCss ?? []) {
          css.add(`${base}/${file}`);
        }
      }
    }
  }

  const list = [...css].sort();
  return `export const getCss = () => ${JSON.stringify(list)};\nexport default getCss;\n`;
}

function getBase(manager: RscPluginManager): string {
  const base = manager.config?.base ?? "/";
  return base.endsWith("/") ? base.slice(0, -1) : base;
}

function findAppEntryChunk(bundle: Rollup.OutputBundle): Rollup.OutputChunk | undefined {
  const entries = Object.values(bundle).filter((output): output is Rollup.OutputChunk => output.type === "chunk" && output.isEntry === true);
  return entries.find((output) => output.name === "index") ?? entries[0];
}

/**
 * Generate the server actions init module
 * This imports all server action modules to register them with registerServerReference
 * Import this module on the server BEFORE handling any server actions
 */
function generateServerActionsInitModule(manager: RscPluginManager): string {
  const imports: string[] = [];

  // Get unique module IDs from server references
  const moduleIds = new Set<string>();
  for (const moduleId of Object.keys(manager.serverReferenceMetaMap)) {
    moduleIds.add(moduleId);
  }

  for (const moduleId of moduleIds) {
    imports.push(`import ${JSON.stringify(moduleId)};`);
  }

  if (imports.length === 0) {
    return `// No server actions to initialize
export {};`;
  }

  return `// Import all server action modules to register them
${imports.join("\n")}

export {};`;
}

/**
 * Generate the assets manifest module for dev mode
 */
function generateAssetsManifestModule(_manager: RscPluginManager, _envName?: string): string {
  // In dev mode, provide a minimal manifest
  const manifest = {
    bootstrapScriptContent: "",
    clientReferenceDeps: {},
    cssLinkPrecedence: true,
  };

  return `export default ${JSON.stringify(manifest, null, 2)};`;
}

/**
 * Generate the server references module
 */
function generateServerReferencesModule(manager: RscPluginManager): string {
  const entries: string[] = [];

  for (const [moduleId, meta] of Object.entries(manager.serverReferenceMetaMap)) {
    for (const name of meta.exportNames) {
      const actionId = `${moduleId}#${name}`;
      entries.push(`  ${JSON.stringify(actionId)}: {
    id: ${JSON.stringify(actionId)},
    name: ${JSON.stringify(name)},
    moduleId: ${JSON.stringify(moduleId)},
  },`);
    }
  }

  if (entries.length === 0) {
    return "export default {};";
  }

  return `export default {
${entries.join("\n")}
};`;
}

/**
 * Generate the browser entry module
 */
function generateBrowserEntryModule(_manager: RscPluginManager): string {
  // This is a wrapper that can be used to bootstrap the client
  return `// Browser entry point for RSC hydration
export { createFromReadableStream } from "@my-react/react-server/client";
export { hydrateRoot } from "@my-react/react-dom/client";
`;
}

function generateRscConfigModule(manager: RscPluginManager): string {
  return `export const rscEndpoint = ${JSON.stringify(manager.rscEndpoint)};\n`;
}

/**
 * Helper to create a virtual module ID
 */
export function toVirtualId(name: string): string {
  return RESOLVED_PREFIX + name;
}

/**
 * Helper to check if an ID is a virtual module
 */
export function isVirtualId(id: string): boolean {
  return id.startsWith(RESOLVED_PREFIX + "virtual:my-react-rsc/");
}
