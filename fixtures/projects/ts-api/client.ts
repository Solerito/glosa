// Nada de esto es un endpoint: son llamadas a otros y búsquedas en un mapa.
import axios from "axios";

const http = axios.create({ baseURL: "/api" });
const cache = new Map<string, unknown>();

export async function loadUsers() {
  cache.get("/users");
  await axios.get("/users");
  await http.post("/users", {});
  return http.delete("/users/1");
}
