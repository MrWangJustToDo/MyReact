import { createElement, type MyReactElementNode } from "@my-react/react";
// eslint-disable-next-line import/no-unresolved
import { createFlightServer, getClientEntryUrl, getCss, moduleLoader } from "virtual:my-react-rsc/ssr";

import { Document } from "./document";

function emptyDocumentStream(): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const css = getCss()
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join("");
  const clientEntry = getClientEntryUrl();

  const html = `<!DOCTYPE html>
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

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(html));
      controller.close();
    },
  });
}

export async function renderHTML(rscStream: ReadableStream<Uint8Array>) {
  try {
    const server = await createFlightServer({
      moduleLoader,
      selectRoot: (payload) => (payload && typeof payload === "object" && "root" in payload ? (payload as { root: unknown }).root : payload),
      wrapRoot: (children) => createElement(Document, { noHydrate: false }, children as MyReactElementNode),
    });

    const htmlStream = await server.renderToStream(rscStream);

    return { htmlStream, status: 200 };
  } catch (error) {
    console.error("[@my-react/rsc-example] SSR failed, falling back to client rendering:", error);
    return { htmlStream: emptyDocumentStream(), status: 500 };
  }
}
