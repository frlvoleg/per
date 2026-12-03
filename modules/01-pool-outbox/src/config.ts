import fs from 'node:fs';
import path from 'node:path';

const envFile = path.resolve(__dirname, '../../../.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

export const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://emp:emp@127.0.0.1:54329/emp';

/** Schema for npm run dev / repro / chaos. Tests use their own schema (m01_test). */
export const DEV_SCHEMA = 'm01';
