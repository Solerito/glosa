// Los endpoints de un proyecto escrito en la prueba, en líneas que se leen.
import { endpointLine } from "./endpoints-format";
import { link } from "./linking-helpers";

export { endpointLine };

export async function routes(files: Record<string, string>): Promise<string[]> {
  return (await link(files)).endpoints.map(endpointLine);
}

export const EXPRESS = 'import express, { Router } from "express";\nconst app = express();\n';
export const FASTIFY = 'import Fastify from "fastify";\nconst app = Fastify();\n';
