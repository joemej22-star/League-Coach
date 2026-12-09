'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { createApi } = require('./api');
const { createMongoRepo } = require('./repo-mongo');

const WEB_DIR = path.join(__dirname, '..', 'web', 'dist');

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

// Express only does transport here: headers, JSON parsing, static files.
// All the rules live in api.js.
function createExpressApp(api, webDir = WEB_DIR) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the service
  app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    next();
  });

  app.get('/healthz', (req, res) => {
    res.set('Cache-Control', 'no-store').type('text/plain').send('ok');
  });

  app.use('/api', express.json({ limit: '25mb' }), async (req, res, next) => {
    try {
      const result = await api.handle({
        method: req.method,
        path: req.baseUrl + req.path,
        query: req.query,
        body: req.body || {},
        headers: req.headers,
        ip: req.ip || 'unknown'
      });
      res.status(result.status).set('Cache-Control', 'no-store').json(result.body);
    } catch (error) {
      next(error);
    }
  });

  app.use(express.static(webDir, { dotfiles: 'ignore', index: 'index.html', maxAge: 0 }));

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found.');
  });

  // Bad JSON, oversized bodies and anything unexpected end up here.
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status = Number(error?.status) >= 400 && Number(error?.status) < 500 ? Number(error.status) : 500;
    const message = status === 413 ? 'Request body is too large.'
      : status === 400 ? 'Request body is not valid JSON.'
        : 'Unexpected server error.';
    if (status === 500) console.error('Unhandled error:', error?.message);
    res.status(status).set('Cache-Control', 'no-store').json({ error: message });
  });

  return app;
}

async function main() {
  const token = process.env.COACH_TOKEN || '';
  if (token.length < 16) {
    console.error('Set COACH_TOKEN to a secret of at least 16 characters (see server/README.md).');
    process.exit(1);
  }
  const mongoUri = process.env.MONGODB_URI || '';
  if (!mongoUri) {
    console.error('Set MONGODB_URI to your MongoDB connection string (see server/README.md).');
    process.exit(1);
  }
  if (!fs.existsSync(path.join(WEB_DIR, 'index.html'))) {
    console.error('The web app is not built yet. Run: npm run build');
    process.exit(1);
  }

  const repo = await createMongoRepo(mongoUri, process.env.MONGODB_DB || 'league_coach');
  const api = createApi({ token, groqApiKey: process.env.GROQ_API_KEY, repo });
  const port = Number(process.env.PORT) || 10000;
  const server = createExpressApp(api).listen(port, '0.0.0.0', () => console.log(`League Coach web service listening on port ${port}`));
  process.on('SIGTERM', () => server.close(() => repo.close().finally(() => process.exit(0))));
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Could not start:', error?.message);
    process.exit(1);
  });
}

module.exports = { createExpressApp };
