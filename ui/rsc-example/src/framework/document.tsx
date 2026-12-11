// eslint-disable-next-line import/no-unresolved
import { getClientEntryUrl, getCss } from "virtual:my-react-rsc/server";

import type { ReactNode } from "react";

/**
 * Server-side full document.
 *
 * MyReact's createRoot/hydrateRoot container is an Element, not a Document, so
 * the whole document is rendered on the server and the client always mounts
 * `#root`. The client entry script lives here (before `</body>`) because
 * `renderToReadableStream` appends bootstrapScriptContent AFTER the root.
 */
export function Document({ children, noHydrate = false }: { children?: ReactNode; noHydrate?: boolean }) {
  const clientEntry = getClientEntryUrl();
  const css = getCss();

  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>MyReact RSC</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        /> */}
        {css.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </head>
      <body>
        <div id="root">{children}</div>
        {noHydrate ? <script>self.__NO_HYDRATE=1</script> : null}
        {clientEntry ? <script type="module" src={clientEntry}></script> : null}
      </body>
    </html>
  );
}
