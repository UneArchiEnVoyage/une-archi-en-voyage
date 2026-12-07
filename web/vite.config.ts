import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Sur GitHub Pages, l'application vit dans /<nom-du-dépôt>/
export default defineConfig({
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
});
