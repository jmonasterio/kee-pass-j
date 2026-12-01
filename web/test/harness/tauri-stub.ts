// Replaces @tauri-apps/api/core and @tauri-apps/api/event in the browser harness. The harness
// bundle aliases both packages to this file, so every invoke from web/src reaches the fake
// backend in entry.ts through window.__harness.invoke. Event listeners never fire.

export type UnlistenFn = () => void;

export function invoke<T = unknown>(cmd: string, args?: unknown): Promise<T> {
  return window.__harness.invoke(cmd, args) as Promise<T>;
}

export async function listen<T>(_event: string, _handler: (event: { payload: T }) => void): Promise<UnlistenFn> {
  return () => {};
}
