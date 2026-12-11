import { PATCH_TYPE, exclude } from "@my-react/react-shared";

import { getKeepVisibleRecorder } from "../runtimeUpdate";
import { fiberToDispatchMap, safeCallWithCurrentFiber } from "../share";

import { MyReactFiberNode } from "./instance";

import type { CustomRenderDispatch } from "../renderDispatch";
import type { MyReactElementNode } from "@my-react/react/type";

export function createFiberNode(
  renderDispatch: CustomRenderDispatch,
  {
    parent,
    type = "append",
  }: {
    parent: MyReactFiberNode | null;
    prevFiber?: MyReactFiberNode;
    type?: "append" | "position";
  },
  element: MyReactElementNode
) {
  const newFiberNode = new MyReactFiberNode(element);

  fiberToDispatchMap.set(newFiberNode, renderDispatch);

  getKeepVisibleRecorder(renderDispatch)?.trackCreated(newFiberNode);

  newFiberNode.parent = parent;

  parent.child = parent.child || newFiberNode;

  renderDispatch.pendingCreate(newFiberNode);

  renderDispatch.pendingUpdate(newFiberNode);

  if (type === "position") {
    renderDispatch.pendingPosition(newFiberNode);
  } else {
    renderDispatch.pendingAppend(newFiberNode);
  }

  renderDispatch.pendingRef(newFiberNode);

  safeCallWithCurrentFiber({
    fiber: newFiberNode,
    action: function safeCallPatchToFiberInitial() {
      renderDispatch.patchToFiberInitial?.(newFiberNode);
    },
  });

  safeCallWithCurrentFiber({
    fiber: newFiberNode,
    action: function safeCallFiberInitialListener() {
      renderDispatch.callOnFiberInitial(newFiberNode);
    },
  });

  if (exclude(newFiberNode.patch, PATCH_TYPE.__update__)) {
    newFiberNode.memoizedProps = newFiberNode.pendingProps;
  }

  return newFiberNode;
}
