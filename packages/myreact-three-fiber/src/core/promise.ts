/** A promise tagged with its state, the protocol React's `use` reads */
export type TrackedPromise<T> = Promise<T> &
  (
    | {
        status: "pending";
      }
    | {
        status: "fulfilled";
        value: T;
      }
    | {
        status: "rejected";
        reason: unknown;
      }
  );

export const isPromiseLike = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> => typeof (value as PromiseLike<T> | undefined)?.then === "function";

export const fulfilled = <T>(value: T): TrackedPromise<T> =>
  Object.assign(Promise.resolve(value), {
    status: "fulfilled",
    value,
  }) as TrackedPromise<T>;

export const rejected = <T>(reason: unknown): TrackedPromise<T> => {
  const promise = Promise.reject(reason);
  // The reason is read from `status`
  promise.catch(() => {});
  return Object.assign(promise, {
    status: "rejected",
    reason,
  }) as TrackedPromise<T>;
};

/** A pending promise, settled once from outside. Its `status` updates the moment it settles */
export const deferred = <T>(): {
  promise: TrackedPromise<T>;
  resolve: (_value: T) => void;
  reject: (_reason: unknown) => void;
} => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = (value) => {
      Object.assign(promise, { status: "fulfilled", value });
      yes(value);
    };
    reject = (reason) => {
      Object.assign(promise, { status: "rejected", reason });
      no(reason);
    };
  });
  Object.assign(promise, { status: "pending" });
  // The reason is read from `status`
  promise.catch(() => {});
  return { promise: promise as TrackedPromise<T>, resolve, reject };
};
