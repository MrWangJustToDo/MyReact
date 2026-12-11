import { __my_react_internal__, __my_react_shared__ } from "@my-react/react/type";
import { include, STATE_TYPE } from "@my-react/react-shared";

import { type CustomRenderDispatch } from "../renderDispatch";
import {
  beginKeepVisibleSnapshot,
  discardKeepVisibleSnapshot,
  processAsyncLoadListOnUpdate,
  updateLoopConcurrentFromRoot,
  updateLoopSyncFromRoot,
} from "../runtimeUpdate";
import { resetLogScope, safeCall, setLogScope } from "../share";

import { scheduleNext } from "./schedule";

import type { MyReactFiberNode } from "../runtimeFiber";

const { globalLoop, currentScheduler } = __my_react_internal__;

const { enableScopeTreeLog } = __my_react_shared__;

function finishUpdateSyncFromRoot(renderDispatch: CustomRenderDispatch) {
  const commitList = renderDispatch.pendingCommitFiberList;

  discardKeepVisibleSnapshot(renderDispatch);

  renderDispatch.resetUpdateFlowRuntimeFiber();

  renderDispatch.pendingCommitFiberList = null;

  __DEV__ && enableScopeTreeLog.current && setLogScope();

  commitList?.length && renderDispatch.reconcileUpdate(commitList, true);

  __DEV__ && enableScopeTreeLog.current && resetLogScope();

  __DEV__ &&
    safeCall(function safeCallAfterDispatchUpdate() {
      renderDispatch.callOnAfterDispatchUpdate(renderDispatch);
    });

  commitList?.length &&
    safeCall(function safeCallFiberHasChangeListener() {
      renderDispatch.callOnFiberChange(commitList);
    });
}

export function updateSyncFromRoot(renderDispatch: CustomRenderDispatch, updatingFibers?: MyReactFiberNode[]) {
  globalLoop.current = true;

  const renderScheduler = currentScheduler.current;

  __DEV__ && enableScopeTreeLog.current && setLogScope();

  beginKeepVisibleSnapshot(renderDispatch, updatingFibers);

  updateLoopSyncFromRoot(renderDispatch);

  processAsyncLoadListOnUpdate(renderDispatch);

  __DEV__ && enableScopeTreeLog.current && resetLogScope();

  finishUpdateSyncFromRoot(renderDispatch);

  renderScheduler.microTask(function callScheduleNext() {
    globalLoop.current = false;

    scheduleNext(renderDispatch);
  });
}

function finishUpdateConcurrentFromRoot(renderDispatch: CustomRenderDispatch) {
  const commitList = renderDispatch.pendingCommitFiberList;

  discardKeepVisibleSnapshot(renderDispatch);

  renderDispatch.resetUpdateFlowRuntimeFiber();

  renderDispatch.pendingCommitFiberList = null;

  __DEV__ && enableScopeTreeLog.current && setLogScope();

  commitList?.length && renderDispatch.reconcileUpdate(commitList);

  __DEV__ && enableScopeTreeLog.current && resetLogScope();

  __DEV__ &&
    safeCall(function safeCallAfterDispatchUpdate() {
      renderDispatch.callOnAfterDispatchUpdate(renderDispatch);
    });

  commitList?.length &&
    safeCall(function safeCallFiberHasChangeListener() {
      renderDispatch.callOnFiberChange(commitList);
    });
}

function checkNextFiberIsSync(renderDispatch: CustomRenderDispatch) {
  const next = renderDispatch.runtimeFiber.nextWorkingFiber;
  return !!next && include(next.state, STATE_TYPE.__triggerSync__ | STATE_TYPE.__triggerSyncForce__);
}

function updateConcurrentNextFrame(renderDispatch: CustomRenderDispatch) {
  const renderScheduler = currentScheduler.current;

  __DEV__ && enableScopeTreeLog.current && setLogScope();

  const hasSync = updateLoopConcurrentFromRoot(renderDispatch);

  __DEV__ && enableScopeTreeLog.current && resetLogScope();

  if (renderDispatch.runtimeFiber.nextWorkingFiber) {
    if (hasSync || checkNextFiberIsSync(renderDispatch)) {
      updateSyncFromRoot(renderDispatch);
    } else {
      // Do not close over prior-slice hasSync — it is always false when yielding.
      renderScheduler.yieldTask(function resumeUpdateConcurrentFromRoot() {
        if (checkNextFiberIsSync(renderDispatch)) {
          updateSyncFromRoot(renderDispatch);
        } else {
          updateConcurrentNextFrame(renderDispatch);
        }
      });
    }
  } else {
    processAsyncLoadListOnUpdate(renderDispatch);

    finishUpdateConcurrentFromRoot(renderDispatch);

    renderScheduler.microTask(function callScheduleNext() {
      globalLoop.current = false;

      scheduleNext(renderDispatch);
    });
  }
}

export function updateConcurrentFromRoot(renderDispatch: CustomRenderDispatch, updatingFibers?: MyReactFiberNode[]) {
  globalLoop.current = true;

  const renderScheduler = currentScheduler.current;

  __DEV__ && enableScopeTreeLog.current && setLogScope();

  beginKeepVisibleSnapshot(renderDispatch, updatingFibers);

  const hasSync = updateLoopConcurrentFromRoot(renderDispatch);

  __DEV__ && enableScopeTreeLog.current && resetLogScope();

  if (renderDispatch.runtimeFiber.nextWorkingFiber) {
    if (hasSync || checkNextFiberIsSync(renderDispatch)) {
      updateSyncFromRoot(renderDispatch);
    } else {
      renderScheduler.yieldTask(function resumeUpdateConcurrentFromRoot() {
        if (checkNextFiberIsSync(renderDispatch)) {
          updateSyncFromRoot(renderDispatch);
        } else {
          updateConcurrentNextFrame(renderDispatch);
        }
      });
    }
  } else {
    processAsyncLoadListOnUpdate(renderDispatch);

    finishUpdateConcurrentFromRoot(renderDispatch);

    renderScheduler.microTask(function callScheduleNext() {
      globalLoop.current = false;

      scheduleNext(renderDispatch);
    });
  }
}
