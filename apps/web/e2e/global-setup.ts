/** Antes de la primera prueba: el servidor tiene que estar con el GitHub de mentira. */
import type { FullConfig } from "@playwright/test";

export default async function setup({ projects }: FullConfig) {
  const response = await fetch(String(projects[0]?.use.baseURL));
  if (response.headers.get("x-fake-github") !== "on") {
    throw new Error("El servidor no ha cargado e2e/fake-github.cjs: podría salir a la red.");
  }
}
