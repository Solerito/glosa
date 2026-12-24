import express from "express";
import api from "./routes";

const app = express();

app.use(express.json());
app.use("/api", api);

/** Para el balanceador. */
app.get("/health", (_req, res) => res.send("ok"));

export default app;
