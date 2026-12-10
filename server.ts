import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const CONFIG_FILE = path.resolve(__dirname, '.zopzy-backend-config.json');
const STATIC_CONFIG_FILE = path.resolve(__dirname, 'zopzy.config.json');
const ENV_EXAMPLE_FILE = path.resolve(__dirname, '.env.example');

function isValidHttpUrl(val: string): boolean {
  return (val.startsWith('https://') || val.startsWith('http://')) && !val.includes('MY_APP_URL');
}

function readUrlFromEnvExample(): string {
  try {
    if (!fs.existsSync(ENV_EXAMPLE_FILE)) return '';
    const content = fs.readFileSync(ENV_EXAMPLE_FILE, 'utf-8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^(?:BACKEND_WEB_APP_URL|GSHEET_WEB_APP_URL)\s*=\s*(.+)$/);
      if (match) {
        const raw = match[1].trim().replace(/^["']|["']$/g, '').trim();
        if (isValidHttpUrl(raw)) return raw;
      }
    }
  } catch {
    // ignore read errors
  }
  return '';
}

function loadSavedWebAppUrl(): string {
  const envUrl = (process.env.BACKEND_WEB_APP_URL || process.env.GSHEET_WEB_APP_URL || '').trim();
  if (isValidHttpUrl(envUrl)) return envUrl;
  for (const file of [CONFIG_FILE, STATIC_CONFIG_FILE]) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const saved = typeof parsed.webAppUrl === 'string' ? parsed.webAppUrl.trim() : '';
        if (isValidHttpUrl(saved)) return saved;
      }
    } catch {
      // ignore malformed local config
    }
  }
  return readUrlFromEnvExample();
}

function saveWebAppUrl(url: string): void {
  try {
    if (url) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify({ webAppUrl: url }, null, 2), 'utf-8');
    } else if (fs.existsSync(CONFIG_FILE)) {
      fs.unlinkSync(CONFIG_FILE);
    }
  } catch {
    // ignore write errors in read-only environments
  }
}

let backendWebAppUrl = loadSavedWebAppUrl();

function maskUrl(url: string): string {
  if (!url) return '';
  if (url.length <= 28) return url;
  return `${url.slice(0, 26)}...${url.slice(-12)}`;
}

async function readJsonSafe<T = Record<string, unknown>>(
  upstream: globalThis.Response
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const rawText = await upstream.text();
  try {
    return { ok: true, data: JSON.parse(rawText) as T };
  } catch {
    const preview = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
    return {
      ok: false,
      error: `Upstream returned non-JSON response (HTTP ${upstream.status}): ${preview || 'empty body'}`,
    };
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, configured: Boolean(backendWebAppUrl) });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(backendWebAppUrl),
      maskedUrl: maskUrl(backendWebAppUrl),
    });
  });

  app.post('/api/config', async (req, res) => {
    const rawUrl = typeof req.body?.webAppUrl === 'string' ? req.body.webAppUrl.trim() : '';
    if (!rawUrl || !isValidHttpUrl(rawUrl)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid http(s) Web App API URL.' });
      return;
    }

    try {
      const sep = rawUrl.includes('?') ? '&' : '?';
      const testRes = await fetch(`${rawUrl}${sep}action=getAll`, { method: 'GET' });
      if (!testRes.ok) {
        res.status(502).json({ ok: false, error: `Endpoint responded with HTTP ${testRes.status}` });
        return;
      }
      const parsed = await readJsonSafe<{ ok?: boolean; data?: unknown; error?: string }>(testRes);
      if (!parsed.ok) {
        res.status(502).json({ ok: false, error: parsed.error });
        return;
      }
      const json = parsed.data;
      if (!json?.ok || !json?.data) {
        res.status(502).json({ ok: false, error: json?.error || 'Unexpected response from Web App endpoint' });
        return;
      }

      backendWebAppUrl = rawUrl;
      saveWebAppUrl(rawUrl);
      res.json({
        ok: true,
        configured: true,
        maskedUrl: maskUrl(backendWebAppUrl),
        data: json.data,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: String((err as Error)?.message || err) });
    }
  });

  app.delete('/api/config', (_req, res) => {
    backendWebAppUrl = '';
    saveWebAppUrl('');
    res.json({ ok: true, configured: false });
  });

  app.get('/api/data', async (_req, res) => {
    if (!backendWebAppUrl) {
      res.json({ ok: true, configured: false, data: null });
      return;
    }
    try {
      const sep = backendWebAppUrl.includes('?') ? '&' : '?';
      const upstream = await fetch(`${backendWebAppUrl}${sep}action=getAll`, { method: 'GET' });
      if (!upstream.ok) {
        res.status(502).json({ ok: false, configured: true, error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const parsed = await readJsonSafe<{ ok?: boolean; data?: unknown; error?: string }>(upstream);
      if (!parsed.ok) {
        res.status(502).json({ ok: false, configured: true, error: parsed.error });
        return;
      }
      const json = parsed.data;
      if (!json?.ok || !json?.data) {
        res.status(502).json({ ok: false, configured: true, error: json?.error || 'Invalid upstream payload' });
        return;
      }
      res.json({ ok: true, configured: true, data: json.data });
    } catch (err) {
      res.status(502).json({ ok: false, configured: true, error: String((err as Error)?.message || err) });
    }
  });

  app.post('/api/action', async (req, res) => {
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const payload = req.body?.payload ?? {};
    if (!action) {
      res.status(400).json({ ok: false, error: 'Missing action' });
      return;
    }
    if (!backendWebAppUrl) {
      res.json({ ok: true, localOnly: true });
      return;
    }
    try {
      const upstream = await fetch(backendWebAppUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload }),
      });
      if (!upstream.ok) {
        res.status(502).json({ ok: false, error: `Upstream HTTP ${upstream.status}` });
        return;
      }
      const parsed = await readJsonSafe<{ ok?: boolean; error?: string }>(upstream);
      if (!parsed.ok) {
        res.status(502).json({ ok: false, error: parsed.error });
        return;
      }
      const json = parsed.data;
      if (!json?.ok) {
        res.status(502).json({ ok: false, error: json?.error || 'Backend persistence rejected action' });
        return;
      }
      res.json({ ok: true, action });
    } catch (err) {
      res.status(502).json({ ok: false, error: String((err as Error)?.message || err) });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          } else if (filePath.endsWith('.css')) {
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zopzy server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
