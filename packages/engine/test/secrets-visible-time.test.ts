// El tiempo de la 3.8 (R12) con mezclas de formas. Aparte, para medirse sin otras pruebas en paralelo.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets } from "../src/security/redact";
import { fastest, SECRETS_LIMIT, SECRETS_TIMEOUT } from "./timing";

describe("R12 de la 3.8: 1 MB en menos de 1 s", () => {
  it("R12: órdenes `mysql -p` entre comillas, una tras otra", { timeout: SECRETS_TIMEOUT }, () => {
    const unit = '"mysql -pab12" ';
    const text = unit.repeat(Math.ceil(1_048_576 / unit.length));
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    expect(fastest(() => hideSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });

  it("R12: media mitad de comparaciones comentadas y media de sumas", {
    timeout: SECRETS_TIMEOUT,
  }, () => {
    const half = (unit: string) => unit.repeat(Math.ceil(524_288 / unit.length)).slice(0, 524_288);
    const text = half('// pwd=="a1b2"\n') + half('pwd="a1b2"+');
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    expect(fastest(() => hideSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});
