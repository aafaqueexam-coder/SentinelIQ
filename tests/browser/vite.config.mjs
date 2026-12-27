/** The website as it is, only without Clerk. */
import path from "node:path";
const website = path.resolve(import.meta.dirname, "../../artifacts/soc-platform");
const { default: base } = await import(path.join(website, "vite.config.ts"));

export default {
  ...base,
  resolve: {
    ...base.resolve,
    alias: [
      { find: /^@clerk\/react(\/internal)?$/, replacement: path.join(import.meta.dirname, "clerk-stub.jsx") },
      { find: /^@\/(.*)/, replacement: `${path.join(website, "src")}/$1` },
    ],
  },
  esbuild: { jsx: "automatic" },
  build: { outDir: process.env.TEST_WEBSITE, emptyOutDir: true },
  preview: { port: 5191, strictPort: true, proxy: { "/api": { target: "http://localhost:3103" } } },
};
