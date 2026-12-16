import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  // Contentment is a Node library that reads its own files (the dashboard, the browser script) at run time:
  // load it from node_modules instead of bundling it.
  ssr: { external: ['contentment'] },
});
