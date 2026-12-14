import { __my_react_internal__, __my_react_shared__, type SuspenseUpdateQueue } from "@my-react/react/type";
import { include, isPromise, merge, remove, STATE_TYPE, UpdateQueueType } from "@my-react/react-shared";

import { defaultDeleteChildEffect } from "../dispatchEffect";
import { defaultResolveAliveSuspenseFiber } from "../dispatchSuspense";
import { type CustomRenderDispatch } from "../renderDispatch";
import { performToNextFiberFromRoot } from "../renderNextWork";
import { triggerUpdate } from "../renderUpdate/trigger";
import { getInstanceFieldByInstance } from "../runtimeGenerate";
import { mountLoopAll } from "../runtimeMount";
import { safeCallWithCurrentFiber } from "../share";

import { FiberTreeRecorder } from "./keepVisible";

import type { SuspenseInstanceField } from "../processSuspense";
import type { MyReactFiberNode } from "../runtimeFiber";

const { enableSuspenseRoot, enableKeepVisibleOnSuspend, enableKeepVisibleAssertion, currentTransitionDepth } = __my_react_shared__;
const { currentScheduler } = __my_react_internal__;

/**
 * Records the committed links an update is about to overwrite, so a suspending update can
 * restore what is already on screen instead of committing a fallback.
 *
 * Stored per render dispatch: `updateConcurrentFromRoot` can yield mid-walk, and another
 * root's update must not clobber this one's recorder.
 */
const keepVisibleRecorderMap = new WeakMap<CustomRenderDispatch, FiberTreeRecorder>();

/**
 * Start recording before the update walk begins.
 *
 * Recording only happens for an already-mounted app whose update was scheduled inside a
 * transition, mirroring React: a plain `setState` that suspends must still show the
 * fallback, only transition work keeps the committed content on screen.
 *
 * The transition is read from the updating fibers (`processState` stamps it there) instead
 * of `currentTransitionDepth`, which is already back to zero when the render runs.
 */
export function beginKeepVisibleSnapshot(renderDispatch: CustomRenderDispatch, updatingFibers?: MyReactFiberNode[]) {
  if (!enableKeepVisibleOnSuspend.current) return;

  if (!renderDispatch.isAppMounted) return;

  if (!hasTransitionUpdate(renderDispatch, updatingFibers)) return;

  // Consume the stamps: the transition only applies to this dispatch.
  updatingFibers?.forEach((fiber) => (fiber.updateInTransition = false));

  const recorder = new FiberTreeRecorder();

  // Dev-only safety net for the whitelist-style rollback: snapshot the committed tree so a
  // missed mutation site is reported instead of silently corrupting the next update. Gated to
  // development builds, so a production bundle can never enable it by flipping the switch.
  if (__DEV__ && enableKeepVisibleAssertion.current) recorder.beginAssertion(renderDispatch.rootFiber);

  // Remember who asked for this round: if it gets discarded, the resume has to re-run these
  // fibers, because the Suspense boundary below them only re-renders its own subtree.
  if (updatingFibers?.length) recorder.triggers = updatingFibers.slice();

  keepVisibleRecorderMap.set(renderDispatch, recorder);
}

function hasTransitionUpdate(renderDispatch: CustomRenderDispatch, updatingFibers?: MyReactFiberNode[]) {
  // The caller passes the pending fibers because `pendingUpdateFiberArray` is already
  // cleared by the time the walk starts.
  const allUpdate = updatingFibers || renderDispatch.pendingUpdateFiberArray.getAll();

  for (let i = 0; i < allUpdate.length; i++) {
    if (allUpdate[i].updateInTransition) return true;
  }

  // Still honour the counter for updates that dispatch synchronously inside the
  // transition callback.
  return !!currentTransitionDepth.current;
}

/**
 * The active recorder, or null when the update is not being tracked.
 *
 * The render helpers call this on every link overwrite, so it must stay allocation-free
 * on the common path.
 */
export function getKeepVisibleRecorder(renderDispatch: CustomRenderDispatch) {
  const recorder = keepVisibleRecorderMap.get(renderDispatch);

  return recorder && recorder.active ? recorder : null;
}

/**
 * The update is committing normally, so nothing has to be restored.
 */
export function discardKeepVisibleSnapshot(renderDispatch: CustomRenderDispatch) {
  keepVisibleRecorderMap.get(renderDispatch)?.discard();

  keepVisibleRecorderMap.delete(renderDispatch);
}

export function clearKeepVisibleSnapshot(renderDispatch: CustomRenderDispatch) {
  keepVisibleRecorderMap.delete(renderDispatch);
}

/**
 * Triggers of the round that a discard dropped, kept until the suspended promise settles.
 *
 * `restore` throws the recorder away, but the resume runs later (when the payload arrives),
 * and it needs to know which fibers started the update: re-rendering the Suspense subtree
 * alone cannot deliver a value that lives in a state owner *above* the boundary.
 */
const discardedTriggerMap = new WeakMap<CustomRenderDispatch, MyReactFiberNode[]>();

export function rememberDiscardedTriggers(renderDispatch: CustomRenderDispatch, triggers: MyReactFiberNode[]) {
  if (triggers.length) discardedTriggerMap.set(renderDispatch, triggers);
}

export function consumeDiscardedTriggers(renderDispatch: CustomRenderDispatch) {
  const triggers = discardedTriggerMap.get(renderDispatch);

  discardedTriggerMap.delete(renderDispatch);

  return triggers || [];
}

export enum updateTypeEnum {
  syncFromRoot,
  syncFromTrigger,
  concurrentFromRoot,
  concurrentFromTrigger,
}

export function triggerFiberUpdateListener(renderDispatch: CustomRenderDispatch, fiber: MyReactFiberNode) {
  safeCallWithCurrentFiber({
    fiber,
    action: function safeCallPatchToFiberUpdate() {
      renderDispatch.patchToFiberUpdate?.(fiber);
    },
  });

  safeCallWithCurrentFiber({
    fiber,
    action: function safeCallFiberUpdateListener() {
      renderDispatch.callOnFiberUpdate(fiber);
    },
  });
}

export function updateLoopSyncFromRoot(renderDispatch: CustomRenderDispatch) {
  while (renderDispatch.runtimeFiber.nextWorkingFiber) {
    renderDispatch.runtimeFiber.retriggerFiber = null;

    const currentFiber = renderDispatch.runtimeFiber.nextWorkingFiber;

    const nextFiber = performToNextFiberFromRoot(renderDispatch, currentFiber);

    const retriggerFiber = renderDispatch.runtimeFiber.retriggerFiber;

    renderDispatch.runtimeFiber.nextWorkingFiber = retriggerFiber || nextFiber;

    renderDispatch.runtimeFiber.retriggerFiber = null;
  }
}

export function updateLoopConcurrentFromRoot(renderDispatch: CustomRenderDispatch) {
  let hasSync = false;

  while (renderDispatch.runtimeFiber.nextWorkingFiber && !renderDispatch.shouldYield()) {
    renderDispatch.runtimeFiber.retriggerFiber = null;

    const currentFiber = renderDispatch.runtimeFiber.nextWorkingFiber;

    hasSync = hasSync || include(currentFiber.state, STATE_TYPE.__triggerSync__ | STATE_TYPE.__triggerSyncForce__);

    const nextFiber = performToNextFiberFromRoot(renderDispatch, currentFiber);

    const retriggerFiber = renderDispatch.runtimeFiber.retriggerFiber;

    renderDispatch.runtimeFiber.nextWorkingFiber = retriggerFiber || nextFiber;

    renderDispatch.runtimeFiber.retriggerFiber = null;
  }

  return hasSync;
}

export function processAsyncLoadListOnUpdate(renderDispatch: CustomRenderDispatch) {
  while (renderDispatch.pendingSuspenseFiberArray?.length) {
    const allPendingSuspenseFiberArray = renderDispatch.pendingSuspenseFiberArray.getAll();

    renderDispatch.pendingSuspenseFiberArray.clear();

    if (renderDispatch.enableAsyncLoad) {
      const allField: SuspenseInstanceField[] = [];

      // The suspended round is going to be discarded, so keep the rendered content and
      // let the resolved promise re-run the update (React-transition behaviour).
      const keepVisibleRecorder = getKeepVisibleRecorder(renderDispatch);

      const keepVisible = !!keepVisibleRecorder && !keepVisibleRecorder.isEmpty();

      allPendingSuspenseFiberArray.forEach((node) => {
        defaultDeleteChildEffect(renderDispatch, node);

        const field = getInstanceFieldByInstance(node.instance) as SuspenseInstanceField;

        const allPendingLoadArray = field.asyncLoadList.getAll().filter((item) => {
          if (isPromise(item)) {
            return typeof item.status !== "string";
          } else {
            // return !item._loading && !item._loaded && !item._error;
            // return !item._loading;
            return true;
          }
        });

        if (allPendingLoadArray.length) {
          Promise.all(
            allPendingLoadArray.map(async (item) => {
              if (isPromise(item)) {
                await renderDispatch.processPromise(item);
              } else {
                await renderDispatch.processLazy(item);
              }

              item._list?.clear();

              field.asyncLoadList.uniDelete(item);
            })
          )
            .then(() => {
              if (renderDispatch.isAppUnmounted) return;

              const aliveNode = defaultResolveAliveSuspenseFiber(node) || renderDispatch.rootFiber;

              if (!aliveNode || include(aliveNode.state, STATE_TYPE.__unmount__)) return;

              // The resumed round is still the same transition: if it suspends again the
              // committed content must stay on screen instead of flashing a fallback.
              // Without this the re-dispatch below is a plain sync update, so keep-visible
              // does not engage and the fallback commits (the flash comes back).
              if (keepVisible) aliveNode.updateInTransition = true;

              aliveNode.state = STATE_TYPE.__triggerSyncForce__;

              const renderScheduler = currentScheduler.current;

              const updater: SuspenseUpdateQueue = {
                type: UpdateQueueType.suspense,
                trigger: aliveNode,
                isSync: true,
                isForce: true,
                payLoad: allPendingLoadArray,
              };

              renderScheduler.dispatchState(updater);

              // The discarded round also dropped the updates that started it. Re-dispatch
              // them so an owner *above* the boundary re-renders and can deliver the value
              // this round was going to commit (e.g. an RSC navigation that swaps the tree).
              // `triggerUpdate` handles the fiber bookkeeping that a raw `dispatchState`
              // cannot: it merges the sync-force state and queues the fiber for a new walk.
              consumeDiscardedTriggers(renderDispatch).forEach((trigger) => {
                if (!trigger || trigger === aliveNode) return;

                if (include(trigger.state, STATE_TYPE.__unmount__)) return;

                // Part of the same transition, for the same reason as `aliveNode` above.
                trigger.updateInTransition = true;

                triggerUpdate(renderDispatch, trigger, STATE_TYPE.__triggerSyncForce__);
              });
            })
            .catch((error) => {
              // Nothing was committed while keeping the previous content visible, so a
              // rejected load would otherwise leave the old UI on screen forever.
              // Re-run the update and let the error reach the boundary.
              if (!keepVisible || renderDispatch.isAppUnmounted) return;

              const aliveNode = defaultResolveAliveSuspenseFiber(node) || renderDispatch.rootFiber;

              if (!aliveNode || include(aliveNode.state, STATE_TYPE.__unmount__)) return;

              clearKeepVisibleSnapshot(renderDispatch);

              currentScheduler.current.dispatchError({ fiber: aliveNode, error });
            });
        }

        // fix hmr
        if (!keepVisible) {
          node.state = STATE_TYPE.__reschedule__;
        }

        if (keepVisible) return;

        field.isHidden = true;

        allField.push(field);
      });

      const root = renderDispatch.rootFiber;

      if (keepVisible) {
        // Drop the whole round: undo the recorded link overwrites, cancel the queued
        // unmounts and commit nothing, so the previous DOM stays exactly as the user sees it.
        //
        // This must happen before the root state below is rewritten: those writes request a
        // re-render for a commit that is about to be discarded, and no snapshot covers
        // `rootFiber.state`, so leaving them in place would corrupt the starting state of the
        // next update (observed as a navigation that silently does nothing).
        keepVisibleRecorder!.restore(renderDispatch);

        rememberDiscardedTriggers(renderDispatch, keepVisibleRecorder!.triggers);

        clearKeepVisibleSnapshot(renderDispatch);

        return;
      }

      root.state = remove(root.state, STATE_TYPE.__stable__);

      root.state = merge(root.state, STATE_TYPE.__retrigger__);

      // TODO use hide tree to improve
      mountLoopAll(renderDispatch, root);

      allField.forEach((field) => (field.isHidden = false));
    } else {
      throw new Error(
        "[@my-react/reconciler] should not process async load list on sync mount without enableAsyncLoad, you may use a wrong renderDispatch instance"
      );
    }
  }

  // TODO update flow
  if (enableSuspenseRoot.current) {
    const suspenseField = getInstanceFieldByInstance(renderDispatch) as SuspenseInstanceField;

    const list = suspenseField.asyncLoadList.getAll();

    if (list.length === 0) return;

    if (renderDispatch.enableAsyncLoad) {
      const allPendingLoadArray = list.filter((item) => {
        if (isPromise(item)) {
          return typeof item.status !== "string";
        } else {
          return !item._loading && !item._loaded && !item._error;
        }
      });

      if (allPendingLoadArray.length) {
        Promise.all(
          allPendingLoadArray.map(async (item) => {
            if (isPromise(item)) {
              await renderDispatch.processPromise(item);
            } else {
              await renderDispatch.processLazy(item);
            }

            const allNode = Array.from(item._list);

            item._list?.clear();

            allNode.forEach((node) => {
              if (renderDispatch.isAppUnmounted || include(node.state, STATE_TYPE.__unmount__)) return;

              node.state = STATE_TYPE.__reschedule__;
            });

            suspenseField.asyncLoadList.uniDelete(item);
          })
        );

        const root = renderDispatch.rootFiber;

        root.state = remove(root.state, STATE_TYPE.__stable__);

        root.state = merge(root.state, STATE_TYPE.__retrigger__);

        // TODO use hide tree to improve
        mountLoopAll(renderDispatch, root);
      }
    } else {
      throw new Error(
        "[@my-react/reconciler] should not process async load list on sync mount without enableAsyncLoad, you may use a wrong renderDispatch instance"
      );
    }
  }
}
