import { exclude, include, isNormalEquals, merge, remove, STATE_TYPE } from "@my-react/react-shared";

import { getKeepVisibleRecorder } from "../runtimeUpdate";
import { NODE_TYPE } from "../share";

import type { CustomRenderDispatch } from "../renderDispatch";
import type { MyReactFiberNode } from "./instance";
import type { MyReactElement, MyReactElementNode, memo } from "@my-react/react/type";

export function updateFiberNode(
  renderDispatch: CustomRenderDispatch,
  {
    fiber,
    parent,
    prevFiber,
  }: {
    fiber: MyReactFiberNode;
    parent: MyReactFiberNode;
    prevFiber: MyReactFiberNode;
  },
  nextElement: MyReactElementNode
) {
  const prevElementType = fiber.elementType;

  const prevProps = fiber.memoizedProps;

  const prevRef = fiber.ref;

  const keepVisibleRecorder = getKeepVisibleRecorder(renderDispatch);

  // Record before *anything* mutates the fiber: `parent` is overwritten on the next line,
  // and a snapshot taken afterwards would restore the new parent instead of the committed
  // one, leaving the rolled-back tree pointing at the discarded layout.
  keepVisibleRecorder?.recordSibling(fiber, fiber.sibling);

  keepVisibleRecorder?.recordElement(fiber);

  fiber.parent = parent;

  fiber.sibling = null;

  parent.child = parent.child || fiber;

  nextElement = fiber._installElement(nextElement);

  const nextElementType = fiber.elementType;

  const nextProps = fiber.pendingProps;

  const nextRef = fiber.ref;

  if (prevElementType !== nextElementType || prevProps !== nextProps) {
    if (include(fiber.type, NODE_TYPE.__memo__)) {
      const typedElement = nextElement as MyReactElement;

      const typedElementType = typedElement.type as ReturnType<typeof memo>;

      const compare = typedElementType.compare || isNormalEquals;

      if (
        exclude(
          fiber.state,
          STATE_TYPE.__triggerSync__ | STATE_TYPE.__triggerConcurrent__ | STATE_TYPE.__triggerSyncForce__ | STATE_TYPE.__triggerConcurrentForce__
        ) &&
        compare(fiber.pendingProps, fiber.memoizedProps)
      ) {
        fiber.state = STATE_TYPE.__stable__;
      } else {
        fiber.state = remove(fiber.state, STATE_TYPE.__stable__);

        fiber.state = merge(fiber.state, STATE_TYPE.__inherit__);
      }
    } else {
      fiber.state = remove(fiber.state, STATE_TYPE.__stable__);

      fiber.state = merge(fiber.state, STATE_TYPE.__inherit__);
    }
  }

  if (fiber.state !== STATE_TYPE.__stable__) {
    if (include(fiber.type, NODE_TYPE.__plain__)) {
      if (!isNormalEquals(fiber.pendingProps, fiber.memoizedProps, (key: string) => key === "children")) {
        renderDispatch.pendingUpdate(fiber);
      }
    }

    if (include(fiber.type, NODE_TYPE.__text__)) {
      renderDispatch.pendingUpdate(fiber);
    }
  }

  if (prevRef !== nextRef) {
    renderDispatch.pendingRef(fiber);
  }

  if (fiber !== prevFiber) {
    renderDispatch.pendingPosition(fiber);
  }

  // if (exclude(fiber.patch, PATCH_TYPE.__update__)) {
  //   fiber.memoizedProps = fiber.pendingProps;
  // }

  return fiber;
}
