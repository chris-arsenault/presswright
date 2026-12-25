import { defineConfig } from "vite";
export default defineConfig({
  server: {
    proxy: Object.fromEntries(
      ["/api", "/media", "/proofs", "/mcp"].map((p) => [
        p,
        "http://127.0.0.1:3610",
      ]),
    ),
  },
});
