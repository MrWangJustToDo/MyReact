"use client";

import { use, startTransition } from "@my-react/react";
import { createRoot, hydrateRoot } from "@my-react/react-dom/client";
import { createFlightClient } from "@my-react/react-server/client";
import { Component, Suspense, useEffect, useMemo, useState } from "react";

import { listenNavigation } from "./navigation";

import type { ClientManifest, FlightClient } from "@my-react/react-server/client";
import type { ErrorInfo, ReactNode } from "react";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("[@my-react/rsc-example] Root element not found");
}

const root = rootElement;

const config = window.__MY_REACT_RSC_CONFIG__;

if (!config?.rscEndpoint) {
  throw new Error("[@my-react/rsc-example] Missing RSC configuration");
}

const actionEndpoint = config.actionEndpoint;
const clientManifest: ClientManifest | undefined = window.__MY_REACT_RSC_CLIENT_MANIFEST__;
// A statically served .html has no injected Flight payload; decoding an empty stream
// would never render. Fall back to fetching /__rsc in that case.
const stream = window.__MY_REACT_RSC_HAS_PAYLOAD__ === true ? window.__MY_REACT_RSC_STREAM__ : undefined;

const fetchPayload = (client: FlightClient, url: string) => client.createFromFetch(fetch(`${config.rscEndpoint}?url=${encodeURIComponent(url)}`));

function isThenable(value: unknown): value is Promise<unknown> {
  return typeof value === "object" && value !== null && typeof (value as Promise<unknown>).then === "function";
}

/**
 * Initial load may still be a Promise (stream / first fetch) → Suspense + use().
 * HMR / navigation: await Flight first, then swap a resolved tree so the previous UI
 * stays visible (official plugin-rsc pattern) instead of flashing the Suspense fallback.
 */
const View = ({ tree }: { tree: unknown }) => {
  if (!isThenable(tree)) {
    return tree as ReactNode;
  }
  const element = use(tree as never);
  return element as ReactNode;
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

const BrowserRoot = ({ client, initialTree }: { client: FlightClient; initialTree: unknown }) => {
  const [tree, setTree] = useState<unknown>(() => initialTree);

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
  const initialTree = useMemo(() => {
    try {
      return attempt === 0 && stream ? client.createFromStream(stream) : fetchPayload(client, window.location.href);
    } catch (error) {
      // Synchronous failures (e.g. a missing fetch) must reach the boundary as a rejection.
      return Promise.reject(error);
    }
  }, [attempt, client]);

  return (
    <FlightErrorBoundary key={attempt} onRetry={() => setAttempt((value) => value + 1)}>
      <BrowserRoot client={client} initialTree={initialTree} />
    </FlightErrorBoundary>
  );
};

async function main() {
  const client = await createFlightClient({ actionEndpoint, clientManifest });
  const app = <BrowserApp client={client} />;

  // SSR mode: hydrate into server-rendered #root. No-SSR: always createRoot (empty shell).
  if (__RSC_ENABLE_SSR__ && stream) {
    hydrateRoot(root, app);
    return;
  }

  createRoot(root).render(app);
}

main();
