// @vitest-environment happy-dom
/** El número de cada entrada del historial, también tras recargar (R10 de la 2.8). */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Como al recargar: el módulo empieza de cero y la entrada conserva su estado. */
async function reloaded(state: { glosaEntry: number } | null) {
  vi.resetModules();
  window.history.replaceState(state, "", "#vista=diagramas");
  return import("../src/navigation/fragment");
}

const pop = (state: { glosaEntry: number } | null) => {
  window.history.replaceState(state, "", "#vista=diagramas");
  window.dispatchEvent(new PopStateEvent("popstate"));
};

beforeEach(() => {
  window.history.replaceState(null, "", "/proyecto");
});

describe("after reloading", () => {
  it("keeps the number of the entry, so back returns to its place", async () => {
    const { goTo, entryKey, takeScroll } = await reloaded({ glosaEntry: 2 });
    Object.defineProperty(window, "scrollY", { value: 340, configurable: true });
    goTo({ module: "stock.ts" });
    expect(entryKey()).toBe(3);
    pop({ glosaEntry: 2 });
    expect(entryKey()).toBe(2);
    expect(takeScroll()).toBe(340);
  });

  it("does not give a new entry the number of one that is behind", async () => {
    const { goTo, entryKey } = await reloaded({ glosaEntry: 2 });
    goTo({ module: "a.ts" });
    goTo({ module: "b.ts" });
    pop({ glosaEntry: 4 });
    goTo({ module: "c.ts" });
    expect(entryKey()).toBe(5);
  });

  it("does the same when the next thing is going forward", async () => {
    const { goTo, entryKey } = await reloaded({ glosaEntry: 1 });
    goTo({ module: "a.ts" });
    pop({ glosaEntry: 6 });
    goTo({ module: "b.ts" });
    expect(entryKey()).toBe(7);
  });

  it("starts at 0 where the history carries no number", async () => {
    const { goTo, entryKey } = await reloaded(null);
    goTo({ module: "a.ts" });
    expect(entryKey()).toBe(1);
  });
});

describe("the entries added for the project on screen", () => {
  // Las apunta Next al navegar, y se puede salir de ellas antes de que la pantalla diga de quién son.
  it("64: carry its number from the start", async () => {
    const { replaceTo, setProjectId } = await reloaded(null);
    replaceTo({ view: "diagramas" });
    setProjectId(null, 123);
    window.history.pushState({ __NA: true }, "", "/proyecto#vista=revision");
    expect(window.history.state).toMatchObject({ glosaOwner: 123 });
    window.history.pushState({ __NA: true }, "", "/");
    expect(window.history.state.glosaOwner).toBeUndefined();
  });
});
