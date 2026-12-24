import Fastify from "fastify";
import orders from "./orders";

const server = Fastify();

server.register(orders, { prefix: "/orders" });

server.get("/ping", async () => "pong");
