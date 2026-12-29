export interface Deferred<Value> {
  readonly promise: Promise<Value>;
  readonly reject: (reason: Error) => void;
  readonly resolve: (value: Readonly<PromiseLike<Value>> | Value) => void;
}

/**
 * A promise with the functions that settle it. This is `Promise.withResolvers`, which some players’
 * browsers may lack. Unlike in a `new Promise` callback, an error thrown after this call doesn’t
 * reject the promise, so call it from an `async` function when the setup can throw.
 */
export const createDeferred = <Value>(): Deferred<Value> => {
  let settle: Pick<Deferred<Value>, "reject" | "resolve"> | undefined;
  // oxlint-disable-next-line promise/avoid-new -- App code’s one constructor call, since `Promise.withResolvers` isn’t in every browser.
  const promise = new Promise<Value>((resolve, reject) => {
    settle = { reject, resolve };
  });
  if (!settle) {
    throw new Error("The promise constructor didn’t run its callback");
  }
  return { promise, ...settle };
};
