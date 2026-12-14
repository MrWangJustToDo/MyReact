import { Scheduler, type RenderScheduler } from "../renderScheduler";

import { createReadonlyRef, createRef } from "./create-ref";

import type { MyReactInternalInstance } from "../internal";
import type { RenderFiber } from "../renderFiber";
import type { RenderHook } from "../renderHook";
import type { ListTreeNode } from "@my-react/react-shared";

// TODO gc

/**
 * @internal
 */
export const fiberToDispatchMap = new Map<RenderFiber, MyReactInternalInstance>();

/**
 * @internal
 */
export const instanceToInitialFieldMap = new Map<MyReactInternalInstance, any>();

/**
 * @internal
 */
export const dispatchToListenerMap = new Map<MyReactInternalInstance, any>();

/**
 * @internal
 */
export const currentCallingFiber: RenderFiber[] = [];

/**
 * @internal
 */
export const currentError = createRef<Error | null>(null);

/**
 * @internal
 */
export const currentScheduler = createRef<RenderScheduler | null>(new Scheduler());

/**
 * @internal
 */
export const globalLoop = createRef(false);

/**
 * @internal
 */
export const recentlyCreatedOwnerStacks = createRef(0);

/**
 * @internal
 */
export const currentRunningFiber = createRef<RenderFiber | null>(null);

/**
 * @internal
 */
export const currentComponentFiber = createRef<RenderFiber | null>(null);

/**
 * @internal
 */
export const currentScopeFiber = createRef<RenderFiber | null>(null);

/**
 * @internal
 */
export const currentHookTreeNode = createRef<ListTreeNode<RenderHook> | null>(null);

/**
 * @internal
 */
export const currentHookNodeIndex = createRef<number>(0);

// ==== feature ==== //
/**
 * @internal
 */
export const enableDebugLog = createRef(false);

/**
 * @internal
 */
export const enableSyncFlush = createRef(false);

/**
 * @internal
 */
export const enableHMRForDev = createReadonlyRef(true);

/**
 * @internal
 */
export const enableOptimizeTreeLog = createRef(true);

/**
 * @internal
 */
export const enableScopeTreeLog = createRef(true);

/**
 * @internal
 */
export const enablePerformanceLog = createRef(true);

// TODO
// double render, 尝试实现优先级中断的渲染
/**
 * @internal
 */
export const enableDoubleRender = createRef(false);

// support "unsafe_" lifecycle
/**
 * @internal
 */
export const enableLegacyLifeCycle = createReadonlyRef(true);

// enable react-18 strict lifecycle method
// for now there are some bug for current flow, should not enable this feature flag
// TODO need improve strictMode flow
/**
 * @internal
 */
export const enableStrictLifeCycle = createRef(false);

/**
 * @internal
 */
export const enableDebugFiled = createRef(true);

/**
 * @internal
 */
export const enableMockReact = createReadonlyRef(true);

/**
 * @internal
 */
export const enableSuspenseRoot = createRef(true);

/**
 * @internal
 *
 * Keep already-committed content on screen while an **update** suspends.
 *
 * By default an update that suspends hides the boundary (`isHidden = true`) and
 * commits the fallback, which replaces content that was already visible — the
 * RSC action/navigation "Loading" flash. With this enabled the current work is
 * discarded instead: nothing is committed, the previous DOM stays untouched, and
 * the pending promise re-runs the update once it settles, so the old content
 * transitions straight to the new one.
 *
 * Experimental: only affects the update path, never the initial mount.
 */
export const enableKeepVisibleOnSuspend = createRef(false);

/**
 * @internal
 *
 * Dev-only completeness assertion for the keep-visible rollback.
 *
 * The rollback is a whitelist: every mutation site has to remember to record the value it
 * is about to overwrite. A missed site leaves the committed tree half-rewritten, and the
 * next update then works on discarded data — silently, and usually surfacing much later as
 * "navigation did nothing".
 *
 * When this is on, a suspended transition update snapshots the tree before the walk and
 * compares it after the rollback, reporting every field that did not come back. It costs
 * one full-tree pass per tracked update, so it stays off unless a caller asks for it, and it
 * is only honoured in development builds.
 */
export const enableKeepVisibleAssertion = createRef(false);

/**
 * @internal
 *
 * Nesting depth of `startTransition` callbacks that are currently executing.
 *
 * React only suppresses the Suspense fallback for updates scheduled inside a transition;
 * a plain `setState` that suspends must still show the fallback. `startTransition` in
 * MyReact is a plain `yieldTask`, so this counter is what lets the reconciler tell the two
 * cases apart.
 */
export const currentTransitionDepth = createRef(0);

/**
 * @internal
 *
 * When enabled, `ref` is treated as a regular prop (React 19 behaviour).
 * When disabled, `ref` is stripped from props and only available via the
 * second argument of `forwardRef` render functions.
 */
export const enableRefAsProp = createRef(false);
