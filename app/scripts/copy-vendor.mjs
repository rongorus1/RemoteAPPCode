// Copia el runtime de @capacitor/core (IIFE autocontenido) a www/vendor/.
// Sin bundler: el core se carga como <script> clásico y expone window.capacitorExports.
// Re-ejecutar (npm run vendor) si se actualiza @capacitor/core.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@capacitor", "core", "dist", "capacitor.js");
const destDir = join(root, "www", "vendor");
mkdirSync(destDir, { recursive: true });
copyFileSync(src, join(destDir, "capacitor.js"));
console.log("[vendor] capacitor.js copiado a www/vendor/");
