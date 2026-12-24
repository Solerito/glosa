import request from "supertest";
import app from "./app";

it("responde", async () => {
  await request(app).get("/health").expect(200);
  await request(app).post("/api/users").expect(201);
});
