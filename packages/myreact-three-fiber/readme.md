## copy from react-three-fiber

SEE https://github.com/pmndrs/react-three-fiber

## Alignment notes

This package tracks `@react-three/fiber@9.8.2` and keeps its public surface where the MyReact
reconciler supports it.

- `createRoot(canvas)` exposes a tracked `root.ready` promise (`pending` / `fulfilled` / `rejected`).
- `root.configure()` also returns a tracked promise and resolves synchronously when the renderer is
  available synchronously. An async `gl` factory keeps it pending until the renderer resolves.
- `root.render()` mounts the first commit synchronously, so the scene exists when it returns.
- `flushSync` and `act` are exported from the package root.
- `three` is a peer dependency (`>=0.156`).

Known gaps: the native/React Native entrypoints and the full 9.8.2 test suite.
