/**
 * Se carga en los `next start` de prueba: codeload contesta desde aquí, cualquier otro host falla y
 * nada sale a la red. El nombre del repositorio elige cómo contesta.
 */
const http = require("node:http");

// La marca con la que las pruebas comprueban que está cargado.
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  if (event === "request") args[1].setHeader("x-fake-github", "on");
  return emit.call(this, event, ...args);
};

const chunk = 1024 * 1024;

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "codeload.github.com") {
    process.stderr.write(`fake-github: salida bloqueada a ${url.hostname}\n`);
    throw new Error("outbound-blocked-in-tests");
  }
  const name = url.pathname.split("/")[2];
  const body = new ReadableStream({
    start(controller) {
      init.signal.addEventListener("abort", () => {
        process.stdout.write("upstream-aborted\n");
        try {
          controller.error(init.signal.reason);
        } catch {}
      });
      const first = new Uint8Array(chunk);
      first.set([0x50, 0x4b, 0x03, 0x04]);
      controller.enqueue(first);
    },
    pull(controller) {
      if (name === "ok") return controller.close();
      if (name === "cut") return controller.error(new Error("cut"));
      // `big` no acaba nunca; `slow` se queda callado.
      if (name === "big") return controller.enqueue(new Uint8Array(chunk));
      return new Promise(() => {});
    },
  });
  return new Response(body);
};
