import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

function chatApiDevPlugin() {
  return {
    name: 'chat-api-dev',
    configureServer(server) {
      server.middlewares.use('/api/chat', async (req, res) => {
        const env = loadEnv(server.config.mode, process.cwd(), '');
        if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
          process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
        }
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        res.json = (obj) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(obj));
          return res;
        };
        try {
          const mod = await server.ssrLoadModule('/api/chat.js');
          await mod.default(req, res);
        } catch (err) {
          console.error('[chat-api-dev]', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Sorry, I could not answer right now. Please try again or contact us at info@e2ecybersolutions.com.' }));
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), chatApiDevPlugin()],
  build: {
    // The three.js chunk is intentionally large but only fetched by the idle-loaded hero scene.
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|react-helmet-async)[\\/]/,
              priority: 30,
            },
            {
              name: 'motion',
              test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 20,
            },
            {
              name: 'motion-graphics',
              test: /node_modules[\\/](gsap|@gsap[\\/]react|lenis)[\\/]/,
              priority: 20,
            },
            {
              name: 'three',
              test: /node_modules[\\/](three|three-stdlib|maath|meshline|troika-three-text|@react-three[\\/](fiber|drei))[\\/]/,
              priority: 25,
            },
            {
              name: 'icons',
              test: /node_modules[\\/]lucide-react[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
})
