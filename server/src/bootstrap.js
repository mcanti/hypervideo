import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Load the repository-level .env before modules capture their configuration.
// Explicit process environment variables (e.g. Docker Compose) take precedence.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
await import('./index.js');
