import { expect, isHydrated, test } from "./fixtures.ts";

const documents = [
  { path: "/", status: 200 },
  { path: "/no-existe", status: 404 },
];

function nonceOf(csp: string | undefined): string {
  const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(csp ?? "")?.[1];
  expect(nonce, `CSP sin nonce: ${csp}`).toBeDefined();
  return nonce ?? "";
}

for (const { path, status } of documents) {
  test.describe(path, () => {
    test("sends a strict policy with a new nonce on every request", async ({ request }) => {
      const first = await request.get(path);
      const second = await request.get(path);
      const csp = first.headers()["content-security-policy"];

      expect(first.status()).toBe(status);
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).not.toContain("'unsafe-inline'");
      expect(nonceOf(csp)).not.toBe(nonceOf(second.headers()["content-security-policy"]));
      expect(first.headers()["x-content-type-options"]).toBe("nosniff");
      expect(first.headers()["referrer-policy"]).toBe("no-referrer");
      expect(first.headers()["x-powered-by"]).toBeUndefined();
    });

    test("puts the nonce on every script and hydrates without violations", async ({
      page,
      watch,
      baseURL,
    }) => {
      const response = await page.goto(path);
      const nonce = nonceOf(response?.headers()["content-security-policy"]);
      await page.waitForLoadState("networkidle");

      expect(response?.status()).toBe(status);
      await expect(page.locator("html")).toHaveAttribute("lang", "es");
      await expect.poll(() => isHydrated(page)).toBe(true);
      // `getAttribute` devuelve vacío para el nonce ya aplicado: se lee la propiedad.
      const nonces = await page.locator("script").evaluateAll((scripts) => {
        return scripts.map((script) => (script as HTMLScriptElement).nonce);
      });
      expect(nonces.length).toBeGreaterThan(0);
      expect(nonces.filter((value) => value !== nonce)).toEqual([]);
      expect(await watch.violations()).toEqual([]);
      expect(watch.requests.filter((url) => new URL(url).origin !== baseURL)).toEqual([]);
    });
  });
}

test("goes back home from the 404 page with the keyboard", async ({ page, watch }) => {
  await page.goto("/no-existe");
  const link = page.getByRole("link", { name: "Volver al inicio" });
  await link.focus();

  await link.press("Enter");

  await expect(page.getByRole("heading", { level: 1 })).toContainText("al margen de tu código");
  await expect.poll(() => isHydrated(page)).toBe(true);
  expect(await watch.violations()).toEqual([]);
});

test("reports a violation when something is injected without nonce", async ({ page, watch }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body { display: none }";
    document.head.append(style);
  });

  await expect.poll(async () => (await watch.violations()).join("\n")).toContain("style-src");
});

// Control de las dos comprobaciones anteriores: con los scripts bloqueados, fallan.
test("detects blocked scripts when the nonce does not match", async ({ page, watch }) => {
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    headers["content-security-policy"] = (headers["content-security-policy"] ?? "").replaceAll(
      /'nonce-[^']+'/g,
      "'nonce-otro'",
    );
    await route.fulfill({ response, headers });
  });

  await page.goto("/");
  await page.waitForLoadState("networkidle");

  expect(await isHydrated(page)).toBe(false);
  expect((await watch.violations()).join("\n")).toContain("script-src");
});

test("ignores the nonce and policy sent by the client", async ({ request }) => {
  const forged = "bm9uY2UtZGVsLWNsaWVudGU=";
  const response = await request.get("/", {
    headers: {
      "x-nonce": forged,
      "content-security-policy": `script-src 'nonce-${forged}'`,
      "content-security-policy-report-only": `script-src 'nonce-${forged}'`,
    },
  });

  expect(response.headers()["content-security-policy"]).not.toContain(forged);
  expect(await response.text()).not.toContain(forged);
});

test("keeps the policy on prefetch requests", async ({ request }) => {
  const response = await request.get("/", {
    headers: { "next-router-prefetch": "1", purpose: "prefetch" },
  });

  nonceOf(response.headers()["content-security-policy"]);
});

test("serves static assets with their own fixed policy", async ({ page, request }) => {
  await page.goto("/");
  const scripts = await page
    .locator("script[src]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("src") ?? ""));
  expect(scripts.length).toBeGreaterThan(0);

  const response = await request.get(scripts[0] ?? "");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-security-policy"]).toBe(
    "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
  );
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("has no image optimizer", async ({ request }) => {
  const remote = await request.get("/_next/image?url=https%3A%2F%2Fexample.com%2Fa.png&w=64&q=75");
  const local = await request.get("/_next/image?url=%2Ffavicon.ico&w=64&q=75");

  expect(remote.status()).toBe(404);
  expect(local.status()).toBe(404);
});
