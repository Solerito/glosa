/** El supervisor con el worker, el reloj y los temporizadores del navegador. */
import { createSupervisor, type Supervisor, type WorkerLike } from "./supervisor";

export function createBrowserSupervisor(): Supervisor {
  return createSupervisor({
    // La forma literal `new Worker(new URL(...))` es la que reconoce el empaquetador.
    createWorker: () =>
      new Worker(new URL("./parse.worker.ts", import.meta.url), { type: "module" }) as WorkerLike,
    clock: {
      now: () => performance.now(),
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout> | undefined),
    },
  });
}
