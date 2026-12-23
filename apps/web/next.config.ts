import type { NextConfig } from "next";
// Con la extensión: esta configuración la carga Node directamente, sin empaquetar.
import { STATIC_ASSET_CSP } from "./src/server/csp.ts";

const nextConfig: NextConfig = {
  // Sin optimizador de imágenes: `/_next/image` responde 404 sin pedir ni registrar
  // la URL que mande el visitante.
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  // `next dev` no crea ni toca `AGENTS.md`: las reglas de agentes están en la raíz.
  agentRules: false,
  // Lo mismo con sus avisos de actualización, que `agentRules` no cubre.
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // Un Web Worker se rige por la CSP de la respuesta de su propio script.
        // Los documentos reciben la suya, con nonce, en `src/proxy.ts`.
        source: "/_next/static/:path+",
        headers: [{ key: "Content-Security-Policy", value: STATIC_ASSET_CSP }],
      },
    ];
  },
};

export default nextConfig;
