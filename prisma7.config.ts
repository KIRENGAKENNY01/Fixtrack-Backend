import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { defineConfig } from 'prisma/config';

// Neon CLI writes DATABASE_URL (pooled) and DATABASE_URL_UNPOOLED (direct) to
// the repository-root .env.local. Backend/.env remains a local fallback.
for (const envPath of ['../.env.local', '.env']) {
  if (existsSync(envPath)) {
    loadEnvFile(envPath);
  }
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url:
      process.env['DIRECT_URL'] ??
      process.env['DATABASE_URL_UNPOOLED'] ??
      process.env['DATABASE_URL'],
  },
});
