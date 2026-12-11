import { merge, PATCH_TYPE, remove, STATE_TYPE, exclude, include } from "@my-react/react-shared";

import type { CustomRenderDispatch } from "../renderDispatch";
import type { MyReactFiberNode } from "../runtimeFiber";

type LinkKind = "child" | "sibling";

type FiberLink = {
  fiber: MyReactFiberNode;
  kind: LinkKind;
  value: MyReactFiberNode | null;
};

/**
 * Fields `_installElement` overwrites during the update walk.
 *
 * Restoring only the links is not enough: a reused fiber has already been rewritten with
 * the new payload by the time the update is known to have suspended, so its own data
 * model has to be rolled back too, otherwise the next update compares against the
 * discarded values.
 */
type FiberElementState = {
  pendingProps: MyReactFiberNode["pendingProps"];
  memoizedProps: MyReactFiberNode["memoizedProps"];
  elementType: MyReactFiberNode["elementType"];
  type: MyReactFiberNode["type"];
  pendingText: MyReactFiberNode["pendingText"];
  parent: MyReactFiberNode["parent"];
  ref: MyReactFiberNode["ref"];
  /**
   * Commit flags the discarded round accumulated (`__update__`, `__append__`, `__position__`,
   * `__create__`, `__ref__`, the three effect bits, `__unmount__`).
   *
   * The DOM was never touched for this round, so leaving any of them set makes the next
   * commit redo work against a tree that already matches the DOM — duplicated appends and
   * positions, and effects that run twice.
   */
  patch: MyReactFiberNode["patch"];
};

/**
 * Records only the committed state that an update is about to overwrite.
 *
 * The update walk destroys two links while rendering: `parentFiber.child = null`
 * (`transformChildrenFiber`) and `fiber.sibling = null` (`updateFiberNode`). Everything
 * else in the committed tree keeps its pointers, so recording the whole tree would cost
 * O(all fibers) on every update — including updates that never suspend.
 *
 * Instead each overwrite is recorded the first time it happens, and the records are
 * dropped as soon as the update is known to commit normally. Cost is then O(fibers that
 * actually re-rendered) per update and O(1) allocations when nothing suspends.
 */
export class FiberTreeRecorder {
  private links: FiberLink[] = [];

  private elements: Array<{ fiber: MyReactFiberNode; state: FiberElementState }> = [];

  private recorded = new Set<MyReactFiberNode>();

  private recordedChild = new Set<MyReactFiberNode>();

  /** Fibers created during this round; they never reached the DOM. */
  private created = new Set<MyReactFiberNode>();

  /**
   * The fibers that triggered this round.
   *
   * A discarded round loses its `pendingUpdateFiberArray` entry (the scheduler clears it
   * before the walk), so the resume path only knows the Suspense fiber that suspended.
   * Re-rendering that subtree is not enough when the update was dispatched *above* the
   * boundary — for example an RSC navigation that swaps the tree at the root: the owner
   * of the new value never re-runs, so the resolved payload never reaches the DOM.
   * Keeping the triggers lets the resume re-dispatch the real source of the update.
   */
  triggers: MyReactFiberNode[] = [];

  active = true;

  isEmpty() {
    return this.links.length === 0;
  }

  trackCreated(fiber: MyReactFiberNode) {
    if (!this.active) return;

    this.created.add(fiber);
  }

  /**
   * Capture a reused fiber's own fields before `_installElement` rewrites them.
   * Only the first call per fiber does anything.
   */
  recordElement(fiber: MyReactFiberNode) {
    if (!this.active) return;

    if (this.recorded.has(fiber)) return;

    this.recorded.add(fiber);

    this.elements.push({
      fiber,
      state: {
        pendingProps: fiber.pendingProps,
        memoizedProps: fiber.memoizedProps,
        elementType: fiber.elementType,
        type: fiber.type,
        pendingText: fiber.pendingText,
        parent: fiber.parent,
        ref: fiber.ref,
        patch: fiber.patch,
      },
    });
  }

  recordChild(fiber: MyReactFiberNode, value: MyReactFiberNode | null) {
    if (!this.active) return;

    if (this.recordedChild.has(fiber)) return;

    this.recordedChild.add(fiber);

    this.links.push({ fiber, kind: "child", value });
  }

  recordSibling(fiber: MyReactFiberNode, value: MyReactFiberNode | null) {
    if (!this.active) return;

    this.links.push({ fiber, kind: "sibling", value });
  }

  /**
   * The update is committing normally, so nothing needs to be restored.
   * Dropping the records here keeps the common path free.
   */
  discard() {
    this.active = false;

    this.links = [];

    this.elements = [];

    this.recorded.clear();

    this.recordedChild.clear();

    this.created.clear();
  }

  /**
   * Undo every recorded overwrite and drop what this round queued for commit.
   *
   * Called when the update suspended: no `pendingUnmount` is applied and no fallback is
   * committed, so the previous DOM stays exactly as the user sees it. The pending promise
   * re-dispatches a sync update once it settles, letting the old content move straight to
   * the new content in a single commit.
   */
  restore(renderDispatch: CustomRenderDispatch) {
    this.active = false;

    for (let i = this.links.length - 1; i >= 0; i--) {
      const link = this.links[i];

      if (link.kind === "child") {
        link.fiber.child = link.value;
      } else {
        link.fiber.sibling = link.value;
      }
    }

    // Put the reused fibers back the way they were before this round rewrote them.
    this.elements.forEach(({ fiber, state }) => {
      fiber.pendingProps = state.pendingProps;

      fiber.memoizedProps = state.memoizedProps;

      fiber.elementType = state.elementType;

      fiber.type = state.type;

      fiber.pendingText = state.pendingText;

      fiber.parent = state.parent;

      fiber.ref = state.ref;

      fiber.patch = state.patch;
    });

    // Effects registered for fibers that never reach the DOM would leak and could run
    // against stale props, so drop them together with the round.
    const dropPendingWork = (fiber: MyReactFiberNode) => {
      renderDispatch.runtimeMap.effectMap.delete(fiber);

      renderDispatch.runtimeMap.layoutEffectMap.delete(fiber);

      renderDispatch.runtimeMap.insertionEffectMap.delete(fiber);

      // Update callbacks queued for this round belong to a commit that will never happen.
      // Leaving them behind makes the next commit run them against a stale tree.
      renderDispatch.runtimeMap.triggerCallbackMap.delete(fiber);

      fiber.patch = remove(fiber.patch, PATCH_TYPE.__effect__ | PATCH_TYPE.__layoutEffect__ | PATCH_TYPE.__insertionEffect__);

      cancelPendingUnmount(renderDispatch, fiber);
    };

    // Cancelling unmounts only on the recorded fibers is not enough: `deleteIfNeed`
    // registers stale children that never had a link overwritten (e.g. a fragment that
    // was expanded). Every fiber this round queued that was *not* created here belongs to
    // the committed tree, so its unmount registration has to be revoked too.
    const restoreCommitted = (fiber: MyReactFiberNode) => {
      if (this.created.has(fiber)) return;

      cancelPendingUnmount(renderDispatch, fiber);

      if (include(fiber.state, STATE_TYPE.__suspense__)) {
        fiber.state = merge(remove(fiber.state, STATE_TYPE.__suspense__), STATE_TYPE.__stable__);
      }
    };

    this.recorded.forEach(restoreCommitted);

    renderDispatch.pendingCommitFiberList?.listToFoot(restoreCommitted);

    this.created.forEach((fiber) => {
      dropPendingWork(fiber);

      if (exclude(fiber.state, STATE_TYPE.__unmount__)) {
        fiber.state = merge(fiber.state, STATE_TYPE.__unmount__);
      }
    });

    this.links = [];

    this.elements = [];

    this.recorded.clear();

    this.recordedChild.clear();

    this.created.clear();

    // `triggers` is intentionally kept: the resume path reads it after the restore to
    // re-dispatch the update that this round dropped.

    // Committing nothing keeps the previous DOM untouched.
    renderDispatch.pendingCommitFiberList = null;

    renderDispatch.pendingCommitFiberPatch = PATCH_TYPE.__initial__;
  }
}

function cancelPendingUnmount(renderDispatch: CustomRenderDispatch, fiber: MyReactFiberNode) {
  if (include(fiber.patch, PATCH_TYPE.__unmount__)) {
    renderDispatch.runtimeMap.unmountMap.delete(fiber);

    fiber.patch = remove(fiber.patch, PATCH_TYPE.__unmount__);
  }
}
