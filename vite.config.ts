import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

// The drawing board (Excalidraw) loads its hand-drawn fonts at run time. Serve
// them from the app itself at /excalidraw/fonts/ so the board works offline and
// never calls a CDN. The large CJK fallback font (Xiaolai, 13 MB) is left out.
const FONTS = path.resolve("node_modules/@excalidraw/excalidraw/dist/prod/fonts");
const SKIP = new Set(["Xiaolai"]);

function fontFiles(): string[] {
  if (!fs.existsSync(FONTS)) return [];
  return fs.readdirSync(FONTS, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile())
    .map(d => path.relative(FONTS, path.join(d.parentPath ?? (d as any).path, d.name)).split(path.sep).join("/"))
    .filter(rel => !SKIP.has(rel.split("/")[0]));
}

function excalidrawFonts(): Plugin {
  return {
    name: "excalidraw-fonts",
    configureServer(server) {
      server.middlewares.use("/excalidraw/fonts/", (req, res, next) => {
        const rel = decodeURIComponent((req.url || "").split("?")[0]).replace(/^\/+/, "");
        const file = path.join(FONTS, rel);
        if (!file.startsWith(FONTS) || SKIP.has(rel.split("/")[0]) || !fs.existsSync(file)) return next();
        res.setHeader("Content-Type", "font/woff2");
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const rel of fontFiles()) {
        this.emitFile({ type: "asset", fileName: `excalidraw/fonts/${rel}`, source: fs.readFileSync(path.join(FONTS, rel)) });
      }
    },
  };
}

export default defineConfig({ plugins: [react(), excalidrawFonts()], server: { port: 1420, strictPort: true }, build: { target: "esnext" } });
