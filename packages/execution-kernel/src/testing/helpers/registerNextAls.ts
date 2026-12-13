import { AsyncLocalStorage } from "node:async_hooks";

if (typeof (globalThis as any).AsyncLocalStorage === "undefined") {
  (globalThis as any).AsyncLocalStorage = AsyncLocalStorage;
}
