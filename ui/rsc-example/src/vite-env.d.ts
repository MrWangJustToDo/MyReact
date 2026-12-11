/// <reference types="vite/client" />

/** From vite.config `define` — true unless `RSC_SSR=0`. */
declare const __RSC_ENABLE_SSR__: boolean;

// Virtual modules from the RSC plugin
declare module "virtual:my-react-rsc/server-actions-init" {
  // This module has no exports - it just imports server action modules to register them
}

declare module "virtual:my-react-rsc/client-references" {
  const references: Record<string, () => Promise<unknown>>;
  export default references;
}

declare module "virtual:my-react-rsc/client-references-ssr" {
  const references: Record<string, () => Promise<unknown>>;
  export default references;
}

/** Framework-owned client runtime adapter (map loader + client runtime). */
declare module "virtual:my-react-rsc/client" {
  export * from "@my-react/react-server/client";
  export const moduleLoader: import("@my-react/react-server/client").ModuleLoader;
}

/** Framework-owned SSR runtime adapter (map loader + server runtime + Document data). */
declare module "virtual:my-react-rsc/ssr" {
  export * from "@my-react/react-server/server";
  export const moduleLoader: import("@my-react/react-server/client").ModuleLoader;
  export const getClientEntryUrl: () => string;
  export const getCss: () => string[];
}

/** Framework-owned RSC runtime adapter (server runtime + Document data). */
declare module "virtual:my-react-rsc/server" {
  export * from "@my-react/react-server/server";
  export const getClientEntryUrl: () => string;
  export const getCss: () => string[];
}

declare module "virtual:my-react-rsc/config" {
  export const rscEndpoint: string;
}

interface ImportMeta {
  readonly viteRsc: {
    loadModule: <T = unknown>(environment: string, entryName?: string) => Promise<T>;
    loadBootstrapScriptContent: (entryName?: string) => string;
  };
}

interface Window {
  /** Set by the server-side Document fallback / No-SSR path. */
  __NO_HYDRATE?: boolean;
}
