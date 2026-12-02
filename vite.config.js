import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

const montraProxy = {
  "/montra": {
    target: "https://api.montramarkets.xyz",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/montra/, ""),
    timeout: 0,
    proxyTimeout: 0,
    configure(proxy) {
      proxy.on("proxyRes", (proxyRes) => {
        const type = String(proxyRes.headers["content-type"] || "");
        if (type.includes("text/event-stream")) {
          proxyRes.headers["cache-control"] = "no-cache, no-transform";
          proxyRes.headers["x-accel-buffering"] = "no";
        }
      });
    },
  },
};

function susRoute() {
  return {
    name: "sus-route",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/sus-behaviour") {
          res.writeHead(302, { Location: "/sus-behaviour/" });
          res.end();
          return;
        }
        if (req.url === "/scan-ca") {
          res.writeHead(302, { Location: "/scan-ca/" });
          res.end();
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [susRoute()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, "index.html"),
        sus: resolve(root, "sus-behaviour/index.html"),
        scan: resolve(root, "scan-ca/index.html"),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: montraProxy,
  },
  preview: {
    port: 5173,
    strictPort: true,
    proxy: montraProxy,
  },
});
