// CJS wrapper to ensure env vars are set before ESM import
process.env.PORT = process.env.PORT || '3000';
import('./server.mjs').catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
