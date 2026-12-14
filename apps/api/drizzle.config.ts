import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` diffs the schema against the migrations folder; it never connects to a database.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/infrastructure/database/schema.ts',
  out: './drizzle',
});
