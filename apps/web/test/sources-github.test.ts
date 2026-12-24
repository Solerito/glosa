import { afterEach, describe, expect, it, vi } from "vitest";
import { fromGitHub } from "../src/input/sources";

const MB = 1024 * 1024;
const request = { owner: "o", repo: "r", ref: null };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function answer(response: () => Response, onLine = true) {
  const calls: [unknown, RequestInit | undefined][] = [];
  vi.stubGlobal("navigator", { onLine });
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    calls.push([input, init]);
    return response();
  });
  return calls;
}

/** El registro final de un zip, con un comentario como el que pone GitHub. */
const END = new Uint8Array([0x50, 0x4b, 5, 6, ...new Array(16).fill(0), 40, 0]);
const TAIL = new Uint8Array(END.length + 40);
TAIL.set(END);

type Ending = "whole" | "broken" | "cut";

/**
 * Entrega `size` bytes en trozos de 1 MB como mucho. `whole` acaba en un zip entero, `broken` da
 * error y `cut` cierra a mitad como si hubiera acabado, que es lo que hace Vercel.
 */
function stream(size: number, ending: Ending = "whole", before = () => {}) {
  const tail = ending === "whole" ? TAIL : new Uint8Array();
  let left = size - tail.length;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (left > 0) {
          const piece = Math.min(left, MB);
          left -= piece;
          controller.enqueue(new Uint8Array(piece));
          return;
        }
        before();
        if (ending === "broken") return controller.error(new Error("cut"));
        if (tail.length > 0) controller.enqueue(tail);
        controller.close();
      },
    }),
  );
}

const open = () => fromGitHub(request, new AbortController().signal, () => {});
const failsWith = (code: string) => expect(open()).rejects.toMatchObject({ code });

describe("fromGitHub", () => {
  it("R5, R6: los nombres van en el cuerpo y sin rama el origen es HEAD", async () => {
    const calls = answer(() => stream(100));
    const input = await open();
    expect(input.origin).toEqual({ kind: "github", owner: "o", repo: "r", ref: "HEAD" });
    expect(calls.map(([url]) => url)).toEqual(["/api/repo"]);
    expect(calls[0]?.[1]?.body).toBe('{"owner":"o","repo":"r","ref":null}');
  });

  it("R4: 40 MB justos valen y un byte más no", async () => {
    answer(() => stream(40 * MB));
    await expect(open()).resolves.toMatchObject({ kind: "zip" });
    answer(() => stream(40 * MB + 1));
    await failsWith("repo-too-large");
  });

  it.each(["broken", "cut"] as const)("R4: un corte a mitad (%s) se explica", async (ending) => {
    answer(() => stream(10, ending));
    await failsWith("repo-unavailable");
    answer(() => stream(39 * MB, ending));
    await failsWith("repo-too-large");
    answer(() => stream(10, ending), false);
    await failsWith("repo-offline");
    vi.useFakeTimers();
    answer(() => stream(10, ending, () => vi.setSystemTime(Date.now() + 60_000)));
    await failsWith("repo-timeout");
  });

  it("R4: una firma del final suelta en mitad de un zip cortado no lo da por entero", async () => {
    answer(() => new Response(new Uint8Array([...TAIL, 1, 2, 3])));
    await failsWith("repo-unavailable");
  });

  it.each([
    [500, "", "repo-unavailable"],
    [503, "null", "repo-unavailable"],
    [504, "<html>", "repo-timeout"],
    [403, '{"code":"forbidden"}', "repo-rejected"],
    [400, '{"code":"invalid-request"}', "repo-rejected"],
    [429, "", "repo-rate-limited"],
  ])("R4: un %i con %j es %s", async (status, body, code) => {
    answer(() => new Response(body, { status }));
    await failsWith(code);
  });
});
