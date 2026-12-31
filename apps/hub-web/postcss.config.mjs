/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    tailwindcss: {},
    // Ensemble Node's stylesheets (the native Nodes view) apply only inside its root: before the rest see them.
    "./postcss-node-scope.cjs": {},
    autoprefixer: {},
    "./postcss-text-scale.cjs": {},
  },
};

export default config;
