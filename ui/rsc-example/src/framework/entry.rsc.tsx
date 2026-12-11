/**
 * RSC request handler (official plugin-rsc style).
 *
 * Dev: Vite thin middleware converts Connect → Request and calls this.
 * Prod: Node server imports dist/rsc and calls this — no Vite.
 *
 * HTML mode depends on `__RSC_ENABLE_SSR__` (from vite `define` / `RSC_SSR` env):
 * - true: Flight → SSR HTML into #root → inject payload → hydrate
 * - false: empty shell → inject payload → createRoot
 */

import { createElement } from "@my-react/react";
import {
  assertSameOriginActionRequest,
  createClientErrorDigest,
  createPublicErrorMessage,
  executeServerAction,
  extractActionIdFromFormData,
  renderToFlightStream,
} from "@my-react/react-server/server";
import { injectRSCPayload } from "rsc-html-stream/server";
// eslint-disable-next-line import/no-unresolved
import { rscEndpoint } from "virtual:my-react-rsc/config";
// eslint-disable-next-line import/no-unresolved
import { getClientEntryUrl, getCss } from "virtual:my-react-rsc/server";

import { jsonResponse, resolveSameOriginPageUrl } from "./request";

import type { renderHTML as RenderHTML } from "./entry.ssr";

const MAX_RSC_BODY_BYTES = 64 * 1024;

async function createRootElement(url: string) {
  const module = await import("../root");
  const Root = module.default || module;

  return createElement(Root, { url });
}

export async function renderRsc(url: string) {
  return renderToFlightStream(await createRootElement(url));
}

async function handleRscEndpoint(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const requestUrl = new URL(request.url);
  let rawPageUrl = requestUrl.searchParams.get("url");

  if (!rawPageUrl && request.method === "POST") {
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_RSC_BODY_BYTES) {
      return jsonResponse(413, { error: "Request body too large" });
    }

    let body: string;
    try {
      body = await request.text();
      if (new TextEncoder().encode(body).length > MAX_RSC_BODY_BYTES) {
        return jsonResponse(413, { error: "Request body too large" });
      }
    } catch {
      return jsonResponse(400, { error: "Failed to read body" });
    }

    try {
      const parsed = JSON.parse(body) as { url?: unknown };
      if (typeof parsed.url === "string") {
        rawPageUrl = parsed.url;
      }
    } catch {
      return jsonResponse(400, { error: "Invalid JSON body" });
    }
  }

  const pageUrl = resolveSameOriginPageUrl(rawPageUrl, request.headers.get("host"));
  if (!pageUrl) {
    return jsonResponse(400, {
      error: "Missing or invalid url parameter (same-origin http(s) or absolute path required)",
    });
  }

  const stream = await renderRsc(pageUrl);
  return new Response(stream, {
    headers: {
      "Content-Type": "text/x-component",
      "Cache-Control": "no-cache",
    },
  });
}

async function handleRscAction(request: Request): Promise<Response> {
  const blocked = assertSameOriginActionRequest(request);
  if (blocked) return blocked;

  // Ensure "use server" modules register before handling (A16)
  // eslint-disable-next-line import/no-unresolved
  await import("virtual:my-react-rsc/server-actions-init");

  const requestUrl = new URL(request.url);
  const pageUrl = resolveSameOriginPageUrl(requestUrl.searchParams.get("url"), request.headers.get("host"));
  if (!pageUrl) {
    return jsonResponse(400, { error: "Missing or invalid url parameter (same-origin http(s) or absolute path required)" });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_RSC_BODY_BYTES) {
    return jsonResponse(413, { error: "Request body too large" });
  }

  const contentType = request.headers.get("content-type") || "";
  let body: FormData | string;
  try {
    body = contentType.startsWith("multipart/form-data") ? await request.formData() : await request.text();
  } catch {
    return jsonResponse(400, { error: "Failed to read body" });
  }

  if (typeof body === "string" && new TextEncoder().encode(body).length > MAX_RSC_BODY_BYTES) {
    return jsonResponse(413, { error: "Request body too large" });
  }

  const headerActionId = request.headers.get("react-server-action");
  const actionId = headerActionId ? decodeURIComponent(headerActionId) : body instanceof FormData ? extractActionIdFromFormData(body) : null;

  if (!actionId) {
    return jsonResponse(400, { error: "Missing server action id" });
  }

  let returnValue: { ok: boolean; data?: unknown; digest?: string; message?: string };

  try {
    const data = await executeServerAction(actionId, body);
    returnValue = { ok: true, data };
  } catch (error) {
    // Build the error payload BEFORE rendering: @lazarv/rsc sanitizes thrown
    // errors to their digest, so reading them after render loses the message.
    const digest = createClientErrorDigest(error, "A");
    const message = createPublicErrorMessage("Server action failed", error);
    returnValue = { ok: false, data: null, digest, message };
  }

  // Serialize the root *element*, not the Flight stream: a ReadableStream would
  // decode as an empty object on the client (`invalid object element type "{}"`).
  const root = await createRootElement(pageUrl);
  const stream = await renderToFlightStream({ root, returnValue } as never, {
    onError: (error) => createClientErrorDigest(error, "R"),
  });

  return new Response(stream, {
    status: returnValue.ok ? 200 : 500,
    headers: {
      "Content-Type": "text/x-component",
      "Cache-Control": "no-cache",
    },
  });
}

function emptyDocumentHtml(): string {
  const css = getCss()
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join("");
  const clientEntry = getClientEntryUrl();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>MyReact RSC</title>
${css}
</head>
<body>
<div id="root"></div>
<script>self.__NO_HYDRATE=1</script>
${clientEntry ? `<script type="module" src="${clientEntry}"></script>` : ""}
</body>
</html>`;
}

function htmlStreamOf(html: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(html));
      controller.close();
    },
  });
}

/**
 * `rsc-html-stream/server` only strips `</body></html>` when a decoded chunk
 * ends with it. MyReact's stream chunk boundaries do not guarantee that, so the
 * injector would append Flight scripts AFTER `</html>`. Strip the trailer here;
 * the injector re-appends it after the Flight scripts.
 */
function stripDocumentTrailer(): TransformStream<Uint8Array, Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let pending = "";

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const keep = 32;
      if (pending.length > keep) {
        const out = pending.slice(0, -keep);
        pending = pending.slice(-keep);
        if (out) controller.enqueue(encoder.encode(out));
      }
    },
    flush(controller) {
      pending += decoder.decode();
      const index = pending.toLowerCase().lastIndexOf("</body>");
      if (index !== -1) {
        pending = pending.slice(0, index);
      }
      if (pending) controller.enqueue(encoder.encode(pending));
    },
  });
}

async function handleHtml(request: Request): Promise<Response> {
  const rscStream = await renderRsc(request.url);

  if (__RSC_ENABLE_SSR__) {
    const [rscForSsr, rscForBrowser] = rscStream.tee();
    let htmlStream: ReadableStream<Uint8Array>;
    let status = 200;

    try {
      const ssrEntry = await import.meta.viteRsc.loadModule<{ renderHTML: typeof RenderHTML }>("ssr", "index");
      const result = await ssrEntry.renderHTML(rscForSsr);
      htmlStream = result.htmlStream;
      status = result.status ?? 200;
    } catch (error) {
      // SSR entry failed to load/render: still inject the Flight payload and let
      // the client createRoot(#root) from the empty Document.
      console.error("[@my-react/rsc-example] SSR entry failed, falling back to client rendering:", error);
      htmlStream = htmlStreamOf(emptyDocumentHtml());
      status = 500;
    }

    return new Response(htmlStream.pipeThrough(stripDocumentTrailer()).pipeThrough(injectRSCPayload(rscForBrowser)), {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  // No-SSR: empty Document + Flight payload; browser createRoot(#root).
  return new Response(htmlStreamOf(emptyDocumentHtml()).pipeThrough(stripDocumentTrailer()).pipeThrough(injectRSCPayload(rscStream)), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === rscEndpoint) {
    if (request.method === "POST" && request.headers.get("react-server-action")) {
      return handleRscAction(request);
    }
    return handleRscEndpoint(request);
  }

  if (request.method === "GET") {
    const accept = request.headers.get("accept") || "";
    if (accept.includes("text/html")) {
      return handleHtml(request);
    }
  }

  return jsonResponse(404, { error: "Not found" });
}

// Official convention: default export is the request handler (or { fetch })
export default handler;

if (import.meta.hot) {
  import.meta.hot.accept();
}
