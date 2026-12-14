"use client";

import "../index.css";

import { use, startTransition, __my_react_shared__ } from "@my-react/react";
import { createRoot, hydrateRoot } from "@my-react/react-dom/client";
import { Component, Suspense, useEffect, useState } from "react";
import { rscStream } from "rsc-html-stream/client";
// eslint-disable-next-line import/no-unresolved
import { createFlightClient, moduleLoader, setServerCallback } from "virtual:my-react-rsc/client";
// eslint-disable-next-line import/no-unresolved
import { rscEndpoint } from "virtual:my-react-rsc/config";

import { listenNavigation } from "./navigation";

import type { FlightClient, RscPayload } from "@my-react/react-server/client";
import type { ErrorInfo, ReactNode } from "react";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("[@my-react/rsc-example] Root element not found");
}

const root = rootElement;

// TEMP R1 verification: keep already-committed content on screen while an action
// update suspends, instead of committing the Suspense fallback. Remove once the
// reconciler behaviour is decided.
__my_react_shared__.enableKeepVisibleOnSuspend.current = true;

// The rollback integrity assertion is off by default because it costs a full-tree pass per
// tracked update; turn it on only while iterating on the keep-visible code paths.
if (import.meta.env.DEV) __my_react_shared__.enableKeepVisibleAssertion.current = true;

// `rsc-html-stream/client` drains the inline Flight scripts injected before
// `</body>`. The stream can only be consumed once; retries always refetch.
const stream = rscStream;

const shouldHydrate = __RSC_ENABLE_SSR__ && !(globalThis as { __NO_HYDRATE?: boolean }).__NO_HYDRATE;

const fetchPayload = (client: FlightClient, url: string) => client.createFromFetch(fetch(`${rscEndpoint}?url=${encodeURIComponent(url)}`));

// The injected stream can be consumed exactly once; every retry refetches.
let injectedStreamConsumed = false;

function loadPayload(client: FlightClient): Promise<unknown> {
  if (stream && !injectedStreamConsumed) {
    injectedStreamConsumed = true;
    return client.createFromStream(stream);
  }

  return fetchPayload(client, window.location.href);
}

function isThenable(value: unknown): value is Promise<unknown> {
  return typeof value === "object" && value !== null && typeof (value as Promise<unknown>).then === "function";
}

/**
 * The initial tree may still be a Promise (injected stream / first fetch). `use()`
 * suspends on it; the runtime awaits the payload inside `mountAsync`
 * (`processAsyncLoadListOnAsyncMount`) and then mounts the children — the hydrating
 * Suspense never commits its fallback, so the server HTML stays on screen.
 *
 * Navigation / HMR resolve the Flight payload first and swap a ready tree, so the
 * previous UI stays visible instead of showing the fallback.
 */
const View = ({ tree }: { tree: unknown }) => {
  if (!isThenable(tree)) {
    return tree as ReactNode;
  }

  return use(tree as never) as ReactNode;
};

type FlightErrorBoundaryProps = {
  children: ReactNode;
  onRetry?: () => void;
};

type FlightErrorBoundaryState = {
  error: Error | null;
};

class FlightErrorBoundary extends Component<FlightErrorBoundaryProps, FlightErrorBoundaryState> {
  state: FlightErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): FlightErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[@my-react/rsc-example] Flight render failed:", error, info);
  }

  handleRetry = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render() {
    const error = this.state.error;

    if (!error) return this.props.children;

    const digest = (error as Error & { digest?: string }).digest;

    return (
      <div role="alert" style={{ margin: "48px auto", maxWidth: 560, padding: 24, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <h2 style={{ marginTop: 0 }}>Failed to load the page</h2>
        <p className="muted">{error.message}</p>
        {digest ? <p className="muted">digest: {digest}</p> : null}
        <button type="button" className="btn" onClick={this.handleRetry}>
          Retry
        </button>
      </div>
    );
  }
}

let applyActionPayload: ((payload: RscPayload) => void) | undefined;

const BrowserRoot = ({ client, initialTree }: { client: FlightClient; initialTree: unknown }) => {
  const [tree, setTree] = useState<unknown>(() => initialTree);

  // Keep the action result in the same tree state as navigation. The server
  // returns `{ root, returnValue }` in one Flight payload.
  useEffect(() => {
    applyActionPayload = (payload) => {
      startTransition(() => setTree(payload.root));
    };
    return () => {
      applyActionPayload = undefined;
    };
  }, []);

  useEffect(() => {
    const refetch = () => {
      void fetchPayload(client, window.location.href)
        .then((element) => {
          startTransition(() => {
            setTree(element);
          });
        })
        .catch((error) => {
          console.error("[@my-react/rsc-example] RSC refetch failed:", error);
        });
    };

    const stopNav = listenNavigation(refetch);

    if (import.meta.hot) {
      import.meta.hot.on("rsc:update", refetch);
    }

    return () => {
      stopNav();
      import.meta.hot?.off("rsc:update", refetch);
    };
  }, [client]);

  return (
    <Suspense fallback={<p className="loading">Loading...</p>}>
      <View tree={tree} />
    </Suspense>
  );
};

const BrowserApp = ({ client }: { client: FlightClient }) => {
  const [attempt, setAttempt] = useState(0);

  // The injected stream can only be consumed once; retries always refetch.
  const initialTree = useState(() => {
    try {
      return loadPayload(client);
    } catch (error) {
      // Synchronous failures (e.g. a missing fetch) must reach the boundary as a rejection.
      return Promise.reject(error);
    }
  })[0];

  return (
    <FlightErrorBoundary key={attempt} onRetry={() => setAttempt((value) => value + 1)}>
      <BrowserRoot client={client} initialTree={initialTree} />
    </FlightErrorBoundary>
  );
};

async function main() {
  const client = await createFlightClient({ rscEndpoint, moduleLoader });

  setServerCallback((payload) => {
    applyActionPayload?.(payload);

    const returnValue = payload?.returnValue;

    if (returnValue?.ok === false) {
      const error = new Error(returnValue.message || "Server action failed") as Error & { digest?: string };
      error.name = "ServerActionError";
      if (returnValue.digest) error.digest = returnValue.digest;
      throw error;
    }
  });

  const app = <BrowserApp client={client} />;

  // SSR: hydrate into the server-rendered #root. The initial tree may still be a
  // pending Flight promise — `use()` suspends and the runtime awaits it inside
  // `mountAsync` before mounting, so no fallback is committed over the SSR HTML.
  // No-SSR / `__NO_HYDRATE`: createRoot on the same #root element.
  if (shouldHydrate) {
    hydrateRoot(root, app);
    return;
  }

  createRoot(root).render(app);
}

main();
