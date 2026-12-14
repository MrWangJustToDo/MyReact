import { merge, PATCH_TYPE, remove, STATE_TYPE, exclude, include } from "@my-react/react-shared";

import type { CustomRenderDispatch } from "../renderDispatch";
import type { MyReactFiberNode } from "../runtimeFiber";

type LinkKind = "child" | "sibling";

/**
 * The committed fields the rollback restores. The assertion compares exactly these, so a
 * field that a mutation site changes without a recorder call shows up as a difference.
 *
 * `patch` is deliberately excluded from the comparison: the discard path legitimately clears
 * bits on it (`cancelPendingUnmount`, `dropPendingWork`), so it can never round-trip exactly
 * and comparing it would only produce false positives.
 */
type FiberAssertState = {
  child: MyReactFiberNode | null;
  sibling: MyReactFiberNode | null;
  parent: MyReactFiberNode | null;
  pendingProps: MyReactFiberNode["pendingProps"];
  memoizedProps: MyReactFiberNode["memoizedProps"];
  elementType: MyReactFiberNode["elementType"];
  type: MyReactFiberNode["type"];
  pendingText: MyReactFiberNode["pendingText"];
  ref: MyReactFiberNode["ref"];
};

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

  /**
   * Dev-only snapshot of the committed tree, taken before the walk so the rollback can be
   * checked against it. `null` when the assertion is off, which is the prod path.
   */
  private assertionSnapshot: Map<MyReactFiberNode, FiberAssertState> | null = null;

  /** Fibers created during this round; they never reached the DOM. */
  private created = new Set<MyReactFiberNode>();

  /**
   * Dev-only: walk the committed tree and remember every field the rollback must restore.
   *
   * Newly created fibers are skipped: they never reached the DOM, so they are torn down
   * rather than restored.
   */
  beginAssertion(root: MyReactFiberNode | undefined) {
    if (!root) return;

    const snapshot = new Map<MyReactFiberNode, FiberAssertState>();

    const walk = (fiber: MyReactFiberNode | null) => {
      while (fiber) {
        snapshot.set(fiber, {
          child: fiber.child,
          sibling: fiber.sibling,
          parent: fiber.parent,
          pendingProps: fiber.pendingProps,
          memoizedProps: fiber.memoizedProps,
          elementType: fiber.elementType,
          type: fiber.type,
          pendingText: fiber.pendingText,
          ref: fiber.ref,
        });

        walk(fiber.child);

        fiber = fiber.sibling;
      }
    };

    walk(root);

    this.assertionSnapshot = snapshot;
  }

  /**
   * Dev-only: compare the tree against the pre-walk snapshot and report every field the
   * rollback failed to restore.
   *
   * A miss here means some mutation site does not record what it overwrites. The tree is
   * already inconsistent at this point, so this cannot repair anything — its only job is to
   * name the fiber and the field instead of letting the next update fail mysteriously.
   */
  private verifyAssertion() {
    const snapshot = this.assertionSnapshot;

    if (!snapshot) return;

    this.assertionSnapshot = null;

    const misses: string[] = [];

    snapshot.forEach((expected, fiber) => {
      // Fibers created by the discarded round are torn down, not restored.
      if (this.created.has(fiber)) return;

      const diffs: string[] = [];

      if (fiber.child !== expected.child) diffs.push("child");

      if (fiber.sibling !== expected.sibling) diffs.push("sibling");

      if (fiber.parent !== expected.parent) diffs.push("parent");

      if (fiber.pendingProps !== expected.pendingProps) diffs.push("pendingProps");

      if (fiber.memoizedProps !== expected.memoizedProps) diffs.push("memoizedProps");

      if (fiber.elementType !== expected.elementType) diffs.push("elementType");

      if (fiber.type !== expected.type) diffs.push("type");

      if (fiber.pendingText !== expected.pendingText) diffs.push("pendingText");

      if (fiber.ref !== expected.ref) diffs.push("ref");

      if (diffs.length) misses.push(`${String(fiber.elementType)}: ${diffs.join(", ")}`);
    });

    if (misses.length) {
      console.error(
        `[@my-react/react] keep-visible rollback left ${misses.length} fiber(s) half-restored, so a discarded round is still visible to the next update. ` +
          `A mutation site is missing its recorder call.\n${misses.slice(0, 20).join("\n")}`
      );
    }
  }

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

    // Committing nothing keeps the previous DOM untouched.
    renderDispatch.pendingCommitFiberList = null;

    renderDispatch.pendingCommitFiberPatch = PATCH_TYPE.__initial__;

    // Must run while `created` is still populated: fibers born in this round are torn down
    // rather than restored, so the check has to skip them.
    this.verifyAssertion();

    this.links = [];

    this.elements = [];

    this.recorded.clear();

    this.recordedChild.clear();

    this.created.clear();

    // `triggers` is intentionally kept: the resume path reads it after the restore to
    // re-dispatch the update that this round dropped.
  }
}

function cancelPendingUnmount(renderDispatch: CustomRenderDispatch, fiber: MyReactFiberNode) {
  if (include(fiber.patch, PATCH_TYPE.__unmount__)) {
    renderDispatch.runtimeMap.unmountMap.delete(fiber);

    fiber.patch = remove(fiber.patch, PATCH_TYPE.__unmount__);
  }
}
