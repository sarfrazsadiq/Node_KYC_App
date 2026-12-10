import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { createDatabase } from './server/db/schema.js';
import { seedDatabaseIfEmpty } from './server/db/seed.js';
import { createApiV1Router } from './server/routes/apiV1.js';

async function startServer() {
  const app = express();
  const PORT = 3000;

  const db = createDatabase();
  seedDatabaseIfEmpty(db);

  app.use('/api/v1', createApiV1Router(db));

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aegis Verify platform listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
