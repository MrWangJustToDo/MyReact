/**
 * @file RSC bootstrap script
 *
 * Single source for the inline bootstrap injected in DEV (`transformIndexHtml`)
 * and BUILD (`emitIndexHtml`). Keeping one copy prevents dev/prod drift.
 *
 * The script mirrors `rsc-html-stream/client`:
 * - drains `window.__FLIGHT_DATA` populated by the server's inline scripts
 * - overrides `push` so later chunks keep streaming into the same ReadableStream
 * - records whether a payload actually arrived, so the client can fall back to
 *   fetching `/__rsc` when the HTML was served without an injected payload
 *   (e.g. a static `index.html` request)
 */

export interface BootstrapScriptOptions {
  rscEndpoint: string;
  actionEndpoint: string;
  /**
   * Build-time client reference manifest. Inlined so the browser can use
   * `createManifestModuleLoader` (per-chunk loading) instead of a full registry bundle.
   */
  clientManifest?: unknown;
}

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function createBootstrapScript(options: BootstrapScriptOptions): string {
  const { rscEndpoint, actionEndpoint, clientManifest } = options;

  const clientManifestLine = clientManifest === undefined ? "" : `window.__MY_REACT_RSC_CLIENT_MANIFEST__ = ${serializeForScript(clientManifest)};`;

  return `
// MyReact RSC Bootstrap
window.__MY_REACT_RSC_CONFIG__ = {
  rscEndpoint: ${JSON.stringify(rscEndpoint)},
  actionEndpoint: ${JSON.stringify(actionEndpoint)},
};
${clientManifestLine}

// RSC Stream Client (same shape as rsc-html-stream/client)
(function() {
  const encoder = new TextEncoder();
  let streamController;
  let received = false;

  window.__MY_REACT_RSC_STREAM__ = new ReadableStream({
    start(controller) {
      if (typeof window === 'undefined') {
        return;
      }
      const handleChunk = (chunk) => {
        received = true;
        if (typeof chunk === 'string') {
          controller.enqueue(encoder.encode(chunk));
        } else {
          controller.enqueue(chunk);
        }
      };
      // Initialize or use existing flight data array
      window.__FLIGHT_DATA = window.__FLIGHT_DATA || [];
      window.__FLIGHT_DATA.forEach(handleChunk);
      // False when the HTML was served without an injected payload (static .html):
      // the client must fetch /__rsc instead of decoding an empty stream.
      window.__MY_REACT_RSC_HAS_PAYLOAD__ = received;
      window.__FLIGHT_DATA.length = 0;
      // Override push to handle new chunks as they arrive
      window.__FLIGHT_DATA.push = (chunk) => {
        handleChunk(chunk);
      };
      streamController = controller;
    },
  });

  // Close when the HTML document has finished parsing.
  // Same pattern as rsc-html-stream/client: body <script> pushes run during parse,
  // then DOMContentLoaded closes. Cold-start "$L…" / lazy misses are usually
  // unresolved client modules (A6), not an early close — do not "fix" by
  // delaying close without a real end-of-flight signal.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      streamController?.close();
    });
  } else {
    streamController?.close();
  }
})();
`;
}
