import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Trois pages : l'accueil, la carte et la page introuvable. FastAPI sert le dossier dist/ (voir api.py).
export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
    rolldownOptions: {
      input: {
        accueil: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app.html"),
        introuvable: resolve(import.meta.dirname, "404.html"),
      },
    },
  },
  // En développement (npm run dev), l'API tourne à côté, sur le port 8010.
  server: { proxy: { "/api": "http://127.0.0.1:8010" } },
});
