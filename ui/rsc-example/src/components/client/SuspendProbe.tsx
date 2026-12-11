"use client";

import { startTransition, useEffect, useRef, useState } from "@my-react/react";
import { Suspense, lazy } from "react";

/**
 * TEMP verification island for keep-visible-on-suspend.
 *
 * Both cards perform the same suspending update; the only difference is how it is scheduled.
 * React semantics:
 *   - plain `setState`   -> the boundary shows its fallback
 *   - `startTransition`  -> the committed content stays visible until the new one is ready
 *
 * Two measurement hazards this file deliberately avoids:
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
const createLazy = (label: string) => {
  const id = Math.random().toString(36).slice(2, 7);

  return lazy(
    () =>
      new Promise<{ default: () => JSX.Element }>((resolve) => {
        setTimeout(() => resolve({ default: () => <em data-verify-loaded={label}>{`${label} #${id}`}</em> }), 600);
      })
  );
};

type Mode = "plain" | "transition";

const Card = ({ title, mode }: { title: string; mode: Mode }) => {
  const contentRef = useRef<HTMLDivElement | null>(null);

  const statsRef = useRef<HTMLParagraphElement | null>(null);

  const latchedRef = useRef(false);

  const clicksRef = useRef(0);

  const fallbackRef = useRef(0);

  const [lazyComponent, setLazyComponent] = useState<{ Lazy: ReturnType<typeof lazy> | null }>({ Lazy: null });

  const writeStats = () => {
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
    const next = { Lazy: createLazy(mode) };

    latchedRef.current = false;

    clicksRef.current += 1;

    writeStats();

    if (mode === "transition") {
      startTransition(() => setLazyComponent(next));
    } else {
      setLazyComponent(next);
    }
  };

  const LazyChild = lazyComponent.Lazy;

  return (
    <div className="widget" data-verify={mode}>
      <p className="widget-label">{title}</p>
      <div className="widget-actions">
        <button type="button" onClick={bump}>
          trigger {mode}
        </button>
      </div>
      <p className="widget-value" ref={statsRef} data-verify-count={mode} />
      <div ref={contentRef} data-verify-content={mode}>
        <Suspense fallback={<p className="loading">{`verifying ${mode}…`}</p>}>
          {LazyChild ? <LazyChild /> : <span data-verify-idle="true">idle - press trigger</span>}
        </Suspense>
      </div>
    </div>
  );
};

export default function SuspendProbe() {
  return (
    <div className="feature-demo feature-demo-row">
      <Card title="Plain setState" mode="plain" />
      <Card title="startTransition" mode="transition" />
    </div>
  );
}
