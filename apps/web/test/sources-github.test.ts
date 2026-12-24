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

/** Entrega `size` bytes en trozos de 1 MB como mucho y acaba, bien o mal. */
function stream(size: number, broken = false, before = () => {}) {
  let left = size;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (left > 0) {
          const piece = Math.min(left, MB);
          left -= piece;
          controller.enqueue(new Uint8Array(piece));
        } else if (broken) {
          before();
          controller.error(new Error("cut"));
        } else controller.close();
      },
    }),
  );
}

const open = () => fromGitHub(request, new AbortController().signal, () => {});
const failsWith = (code: string) => expect(open()).rejects.toMatchObject({ code });

describe("fromGitHub", () => {
  it("R5, R6: los nombres van en el cuerpo y sin rama el origen es HEAD", async () => {
    const calls = answer(() => stream(10));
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

  it("R4: un corte a mitad se explica por lo que había llegado", async () => {
    answer(() => stream(10, true));
    await failsWith("repo-unavailable");
    answer(() => stream(39 * MB, true));
    await failsWith("repo-too-large");
    answer(() => stream(10, true), false);
    await failsWith("repo-offline");
    vi.useFakeTimers();
    answer(() => stream(10, true, () => vi.setSystemTime(Date.now() + 60_000)));
    await failsWith("repo-timeout");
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
