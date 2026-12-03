import { Client } from 'pg';
import { DATABASE_URL } from '../src/config';

export default async function globalSetup() {
  const client = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (err) {
    throw new Error(
      `\n\nPostgreSQL не отвечает: ${DATABASE_URL} (${(err as Error).message}).\n` +
        'Запусти базу из корня репозитория:  npm run db:start   (или: docker compose up -d)\n',
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}
