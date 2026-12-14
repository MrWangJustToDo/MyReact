"use client";

import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "@my-react/react";
import { Component, Suspense, lazy } from "react";

import type { ReactNode } from "react";

/**
 * TEMP verification island for keep-visible-on-suspend.
 *
 * Every card performs a suspending update inside `startTransition`, so the committed content
 * must stay on screen instead of swapping in the fallback. The cards differ only in *what*
 * the suspended subtree looks like, because the rollback path special-cases those shapes:
 *
 *   - `plain`      control: a plain `setState` must still show the fallback
 *   - `transition` control: the same update under `startTransition` must not
 *   - `fragment`   a `<>…</>` child: `deleteIfNeed` registers children whose link was never
 *                  overwritten, so the discard has to revoke those unmount registrations
 *   - `reject`     the loader rejects: the discard must not leave the old UI frozen forever
 *   - `layout`     `useLayoutEffect` in the suspended subtree: its queued effect has to be
 *                  dropped with the round, not run against discarded props
 *
 * Measurement hazards this file deliberately avoids:
 *
 * 1. Counters must NOT live in state. A discarded keep-visible round also discards ordinary
 *    updates scheduled in the same event, so a state-based counter reads 0 exactly when the
 *    behaviour under test fires. Counters are written straight to DOM via refs instead.
 * 2. The observer must NOT watch a subtree the counters live in. Rewriting the counter text
 *    inside the observed subtree re-triggers the observer and loops forever (observed:
 *    fallback=26468). The observer watches only the content box, and latches per click.
 *
 * A fresh `lazy()` is created per click: the runtime suspends on an unloaded lazy and awaits
 * it itself, so every click genuinely suspends.
 *
 * Remove together with the keep-visible verification.
 */
type Scenario = "plain" | "transition" | "fragment" | "reject" | "layout";

/**
 * Readout store consumed by `public/kv-probe.js`.
 *
 * The DOM counters are enough for a human, but the `reject` card is unmounted by its error
 * boundary, which would also take its `data-verify-count` node with it. Publishing to `window`
 * keeps every reading alive past that unmount so the script can dump them all at the end.
 */
type ProbeReadout = { clicks: number; fallback: number };

type ProbeStore = { cards: Record<string, ProbeReadout>; meta: { layoutRuns: number; rejected: number } };

const probeStore = (): ProbeStore | null => {
  if (typeof window === "undefined") return null;

  const host = window as unknown as { __KV_PROBE__?: ProbeStore };

  host.__KV_PROBE__ ||= { cards: {}, meta: { layoutRuns: 0, rejected: 0 } };

  return host.__KV_PROBE__;
};

const publishReadout = (scenario: Scenario, readout: ProbeReadout) => {
  const store = probeStore();

  if (store) store.cards[scenario] = readout;
};

const bumpMeta = (key: "layoutRuns" | "rejected") => {
  const store = probeStore();

  if (store) store.meta[key] += 1;
};

const buildLazy = (scenario: Scenario, id: string) => {
  if (scenario === "reject") {
    return lazy(
      () =>
        new Promise<{ default: () => JSX.Element }>((_resolve, reject) => {
          setTimeout(() => reject(new Error(`[SuspendProbe] rejected ${id}`)), 400);
        })
    );
  }

  return lazy(
    () =>
      new Promise<{ default: () => JSX.Element }>((resolve) => {
        setTimeout(() => resolve({ default: () => <em data-verify-loaded={scenario}>{`${scenario} #${id}`}</em> }), 600);
      })
  );
};

/**
 * `useLayoutEffect` carrier, mounted *outside* the suspended child.
 *
 * It re-runs whenever `label` changes, so a transition update that suspends registers a new
 * layout effect in the discarded round. `restore` has to drop that registration: if it leaks,
 * the next commit runs it against props that were never committed.
 */
const LayoutEffectChild = ({ label }: { label: string }) => {
  useLayoutEffect(() => {
    bumpMeta("layoutRuns");

    const node = document.getElementById("kv-layout-count");

    if (node) node.textContent = String(Number(node.textContent || "0") + 1);
  }, [label]);

  return <em data-verify-loaded="layout">{`layout ${label}`}</em>;
};

const Card = ({ title, scenario }: { title: string; scenario: Scenario }) => {
  const contentRef = useRef<HTMLDivElement | null>(null);

  const statsRef = useRef<HTMLParagraphElement | null>(null);

  const latchedRef = useRef(false);

  const clicksRef = useRef(0);

  const fallbackRef = useRef(0);

  const [slot, setSlot] = useState<{ Lazy: ReturnType<typeof lazy> | null; id: string }>({ Lazy: null, id: "" });

  const writeStats = () => {
    publishReadout(scenario, { clicks: clicksRef.current, fallback: fallbackRef.current });

    const node = statsRef.current;

    if (node) node.textContent = `clicks=${clicksRef.current} fallback=${fallbackRef.current}`;
  };

  useEffect(() => {
    const node = contentRef.current;

    if (!node) return;

    const observer = new MutationObserver(() => {
      if (latchedRef.current) return;

      if (node.querySelector(".loading")) {
        latchedRef.current = true;

        fallbackRef.current += 1;

        writeStats();
      }
    });

    observer.observe(node, { childList: true, subtree: true });

    writeStats();

    return () => observer.disconnect();
  }, []);

  const bump = () => {
    const id = Math.random().toString(36).slice(2, 7);

    const next = { Lazy: buildLazy(scenario, id), id };

    latchedRef.current = false;

    clicksRef.current += 1;

    writeStats();

    if (scenario === "plain") {
      setSlot(next);
    } else {
      startTransition(() => setSlot(next));
    }
  };

  const LazyChild = slot.Lazy;

  const renderContent = () => {
    if (!LazyChild) {
      return scenario === "layout" ? <LayoutEffectChild label="idle" /> : <span data-verify-idle="true">idle - press trigger</span>;
    }

    if (scenario === "fragment") {
      return (
        <>
          <span data-verify-frag="head">head</span>
          <LazyChild />
          <span data-verify-frag="tail">tail</span>
        </>
      );
    }

    if (scenario === "layout") {
      // The carrier stays mounted; only `label` changes, so the suspended round registers a
      // fresh layout effect that the discard must drop.
      return (
        <>
          <LayoutEffectChild label={slot.id} />
          <LazyChild />
        </>
      );
    }

    return <LazyChild />;
  };

  return (
    <div className="widget" data-verify={scenario}>
      <p className="widget-label">{title}</p>
      <div className="widget-actions">
        <button type="button" onClick={bump}>
          trigger {scenario}
        </button>
      </div>
      <p className="widget-value" ref={statsRef} data-verify-count={scenario} />
      <div ref={contentRef} data-verify-content={scenario}>
        <Suspense fallback={<p className="loading">{`verifying ${scenario}…`}</p>}>{renderContent()}</Suspense>
      </div>
    </div>
  );
};

/**
 * `reject` needs its error handler above the boundary under test, otherwise the whole probe is
 * replaced by the router's error screen and the counters disappear with it.
 */
class RejectBoundary extends Component<{ children: ReactNode }, { failed: number }> {
  state = { failed: 0 };

  static getDerivedStateFromError() {
    return { failed: 1 };
  }

  componentDidCatch(error: Error) {
    bumpMeta("rejected");

    const node = document.getElementById("kv-reject-count");

    if (node) node.textContent = String(Number(node.textContent || "0") + 1);

    console.warn("[SuspendProbe] rejected as expected:", error.message);
  }

  render() {
    if (this.state.failed) {
      return (
        <button
          type="button"
          className="btn"
          onClick={() => {
            this.setState({ failed: 0 });
          }}
        >
          recovered - go to another page and back to retry
        </button>
      );
    }

    return this.props.children;
  }
}

export default function SuspendProbe() {
  return (
    <div className="feature-demo feature-demo-stack">
      <div className="feature-demo feature-demo-row">
        <Card title="Plain setState" scenario="plain" />
        <Card title="startTransition" scenario="transition" />
      </div>
      <div className="feature-demo feature-demo-row">
        <Card title="Fragment child" scenario="fragment" />
        <RejectBoundary>
          <Card title="Loader rejects" scenario="reject" />
        </RejectBoundary>
        <Card title="useLayoutEffect" scenario="layout" />
      </div>
      <p className="muted">
        layout effect runs=<span id="kv-layout-count">0</span> rejected=<span id="kv-reject-count">0</span>
      </p>
    </div>
  );
}
