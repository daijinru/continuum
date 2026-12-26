import { createRequire } from "node:module";
import { defineConfig } from "vite";

export default defineConfig({
  worker: {
    plugins: () => [
      {
        name: "markdown-worker-entities",
        enforce: "pre",
        // The browser entry uses document.createElement. Use the package's
        // DOM-free default entry inside workers, leaving the main app alone.
        resolveId(id, importer) {
          if (importer && id === "decode-named-character-reference")
            return createRequire(importer).resolve(id);
        },
      },
    ],
  },
});
