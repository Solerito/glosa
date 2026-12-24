import type { FastifyInstance } from "fastify";

async function listOrders() {
  return [];
}

export default async function orders(fastify: FastifyInstance) {
  fastify.get("/", listOrders);
  fastify.route({ method: ["GET", "HEAD"], url: "/:id", handler: showOrder });
  fastify.post<{ Body: unknown }>("/", { schema: {} }, async () => null);
}

async function showOrder() {
  return null;
}
