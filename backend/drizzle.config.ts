import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "[drizzle] DATABASE_URL is not set. Copy .env.example to .env and fill in real values first."
  );
}

export default defineConfig({
  schema: "./backend/drizzle/schema.ts",
  out: "./backend/drizzle/migrations",
  dialect: "mysql",
  dbCredentials: {
    url: databaseUrl,
  },
});
