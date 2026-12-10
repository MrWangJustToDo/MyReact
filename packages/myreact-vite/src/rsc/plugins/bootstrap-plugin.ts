/**
 * @file RSC Bootstrap Plugin
 * Inject RSC configuration and client-side stream integration into HTML
 *
 * Uses rsc-html-stream pattern for client-side RSC payload consumption
 */

import { createBootstrapScript } from "../bootstrap-script";

import type { Plugin } from "vite";

export interface BootstrapPluginOptions {
  rscEndpoint: string;
  actionEndpoint: string;
}

/**
 * Create the RSC bootstrap plugin
 * Injects RSC configuration and rsc-html-stream client integration into the HTML head.
 *
 * Client components are loaded through the build-time client manifest
 * (`window.__MY_REACT_RSC_CLIENT_MANIFEST__`), so the client entry no longer needs
 * to import a registry that bundles every client component.
 */
export function createBootstrapPlugin(options: BootstrapPluginOptions): Plugin {
  const { rscEndpoint, actionEndpoint } = options;

  return {
    name: "vite:my-react-rsc-bootstrap",

    transformIndexHtml() {
      return [
        {
          tag: "script",
          attrs: { type: "module" },
          children: createBootstrapScript({ rscEndpoint, actionEndpoint }),
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

/**
 * Get the RSC stream on the client
 * This is the ReadableStream containing the RSC payload
 * that was injected by the server
 */
export function getClientRSCStream(): ReadableStream<Uint8Array> | null {
  if (typeof window !== "undefined") {
    return window.__MY_REACT_RSC_STREAM__ ?? null;
  }
  return null;
}
