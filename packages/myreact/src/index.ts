import { Strict as StrictMode, Fragment, Suspense, Profiler, Activity } from "@my-react/react-shared";

import { count, forEach, map, only, toArray } from "./children";
import {
  useActionState,
  useFormStatus,
  ViewTransition,
  addTransitionType,
  unstable_LegacyHidden,
  unstable_Scope,
  unstable_SuspenseList,
  unstable_TracingMarker,
  unstable_getCacheForType,
  unstable_useCacheRefresh,
} from "./compat";
import { MyReactComponent, MyReactPureComponent } from "./component";
import { createElement, cloneElement, createFactory, isValidElement, forwardRef, createContext, memo, lazy } from "./element";
import {
  use,
  useId,
  useRef,
  useMemo,
  useState,
  useEffect,
  useSignal,
  useReducer,
  useContext,
  useCallback,
  useDebugValue,
  useOptimistic,
  useTransition,
  useLayoutEffect,
  useDeferredValue,
  useInsertionEffect,
  useImperativeHandle,
  useSyncExternalStore,
  useEffectEvent,
} from "./hook";
import { MyReactInternalInstance } from "./internal";
import {
  createRef,
  createReadonlyRef,
  startTransition,
  currentRunningFiber,
  currentHookTreeNode,
  currentHookNodeIndex,
  currentComponentFiber,
  currentCallingFiber,
  currentError,
  currentTransitionDepth,
  globalLoop,
  recentlyCreatedOwnerStacks,
  enableDebugLog,
  enableSyncFlush,
  enableHMRForDev,
  enableDebugFiled,
  enableSuspenseRoot,
  enableKeepVisibleOnSuspend,
  enableKeepVisibleAssertion,
  enableDoubleRender,
  enableScopeTreeLog,
  enableOptimizeTreeLog,
  enableLegacyLifeCycle,
  enablePerformanceLog,
  enableMockReact,
  enableRefAsProp,
  yieldTask,
  macroTask,
  microTask,
  currentScopeFiber,
  act,
  cache,
  cacheSignal,
  Dispatcher,
  fiberToDispatchMap,
  dispatchToListenerMap,
  instanceToInitialFieldMap,
  currentScheduler,
  captureOwnerStack,
  getMyReactElementName,
  getMyReactElementTypeName,
  cacheLazy,
} from "./share";

/**
 * @public
 */
const Component = MyReactComponent;

/**
 * @public
 */
const PureComponent = MyReactPureComponent as typeof MyReactComponent;

/**
 * @public
 */
const version = enableMockReact.current ? "18.2.0" : __VERSION__;

/**
 * @beta
 */
const __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED = {
  ReactCurrentActQueue: {},
  ReactCurrentBatchConfig: {},
  ReactCurrentDispatcher: Dispatcher,
  ReactCurrentOwner: { current: null },
  ReactDebugCurrentFrame: {},
};

/**
 * @public
 */
const __my_react_shared__ = {
  enableMockReact,
  enableDebugLog,
  enableSyncFlush,
  enableHMRForDev,
  enableDebugFiled,
  enableScopeTreeLog,
  enableDoubleRender,
  enableSuspenseRoot,
  enableKeepVisibleOnSuspend,
  enableKeepVisibleAssertion,
  currentTransitionDepth,
  enableLegacyLifeCycle,
  enableOptimizeTreeLog,
  enablePerformanceLog,
  enableRefAsProp,
};

/**
 * @public
 */
const __my_react_scheduler__ = {
  yieldTask,
  macroTask,
  microTask,
};

/**
 * @public
 */
const __my_react_internal__ = {
  MyReactInternalInstance,
  globalLoop,
  cacheLazy,
  recentlyCreatedOwnerStacks,

  createReadonlyRef,
  Dispatcher,

  getMyReactElementName,
  getMyReactElementTypeName,

  fiberToDispatchMap,
  dispatchToListenerMap,
  instanceToInitialFieldMap,

  currentScheduler,
  currentScopeFiber,
  currentRunningFiber,
  currentCallingFiber,
  currentHookTreeNode,
  currentHookNodeIndex,
  currentComponentFiber,
  currentError,
};

/**
 * @public
 */
const Children = {
  map,
  only,
  count,
  toArray,
  forEach,
};

const isMyReact = true;

export {
  Component,
  PureComponent,
  createElement,
  cloneElement,
  createFactory,
  isValidElement,
  startTransition,
  lazy,
  memo,
  cache,
  cacheSignal,
  createRef,
  forwardRef,
  createContext,
  // symbol
  Profiler,
  Fragment,
  Suspense,
  StrictMode,
  Activity,
  // hook
  use,
  useId,
  useRef,
  useMemo,
  useState,
  useSignal,
  useEffect,
  useReducer,
  useContext,
  useCallback,
  useDebugValue,
  useOptimistic,
  useTransition,
  useLayoutEffect,
  useDeferredValue,
  useInsertionEffect,
  useImperativeHandle,
  useSyncExternalStore,
  // React 19+ / experimental hooks
  useActionState,
  useFormStatus,
  useEffectEvent,
  // React 19+ features
  ViewTransition,
  addTransitionType,
  // unstable/experimental features
  unstable_LegacyHidden,
  unstable_Scope,
  unstable_SuspenseList,
  unstable_TracingMarker,
  unstable_getCacheForType,
  unstable_useCacheRefresh,
  // utilities
  Children,
  captureOwnerStack,
  __my_react_scheduler__,
  __my_react_internal__,
  __my_react_shared__,
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,
  version,
  isMyReact,
  act,
};

export type { Action, Reducer, RenderHook, RenderHookParams, DefaultRenderHook } from "./renderHook";

export type { RenderFiber, DefaultRenderFiber } from "./renderFiber";

export type { RenderScheduler, DefaultRenderScheduler } from "./renderScheduler";

export type { Dispatcher } from "./share";

export type {
  UpdateQueue,
  ComponentUpdateQueue,
  HookUpdateQueue,
  HMRUpdateQueue,
  TriggerUpdateQueue,
  ContextUpdateQueue,
  SuspenseUpdateQueue,
  LazyUpdateQueue,
  PromiseUpdateQueue,
} from "./renderQueue";

export type {
  LikeJSX,
  LikeReactNode,
  Props,
  MemoType,
  LazyType,
  ForwardRefType,
  ContextObjectType,
  CreateElementProps,
  CreateElementConfig,
  MyReactElement,
  MyReactElementType,
  MyReactElementNode,
  MyReactComponentType,
  ArrayMyReactElementNode,
  ArrayMyReactElementChildren,
  MaybeArrayMyReactElementNode,
  MyReactClassComponent,
  MyReactObjectComponent,
  MyReactFunctionComponent,
  MixinMyReactClassComponent,
  MixinMyReactObjectComponent,
  MixinMyReactFunctionComponent,
} from "./element";

export type { MyReactInternalInstance } from "./internal";

export type { MyReactComponent, ErrorInfo } from "./component";
