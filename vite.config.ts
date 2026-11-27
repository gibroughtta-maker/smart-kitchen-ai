import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { callNim, DEFAULT_NIM_MODEL, parseAiRequest } from './api/ai';

/** Local stand-in for the Vercel `/api/ai` function (no auth — dev only). */
function localAiApi(env: Record<string, string>): Plugin {
  return {
    name: 'local-ai-api',
    configureServer(server) {
      server.middlewares.use('/api/ai', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        const send = (status: number, body: object) => {
          res.statusCode = status;
          res.end(JSON.stringify(body));
        };

        const apiKey = env.NVIDIA_API_KEY;
        if (!apiKey) return send(500, { error: 'Missing NVIDIA_API_KEY in .env.local' });

        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            return send(400, { error: 'Invalid JSON body' });
          }

          const parsed = parseAiRequest(body);
          if (typeof parsed === 'string') return send(400, { error: parsed });

          const result = await callNim(parsed, apiKey, env.NVIDIA_MODEL || DEFAULT_NIM_MODEL);
          if (!result.ok) {
            console.error('[local AI] NIM error', result.status, result.error);
            return send(502, { error: 'AI Service Error', details: result.error });
          }
          send(200, { text: result.text });
        } catch (err) {
          console.error('[local AI] error', err);
          send(500, { error: 'Internal Server Error' });
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react(), localAiApi(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    }
  };
});
