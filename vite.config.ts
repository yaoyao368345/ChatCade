import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(projectRoot, "src", "app"),
  appType: "mpa",
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: resolve(projectRoot, "dist"),
    emptyOutDir: false,
  },
});
