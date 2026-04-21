import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type DrizzleClient = PostgresJsDatabase<typeof schema>;

let cachedDb: DrizzleClient | null = null;

export function getDb(): DrizzleClient {
  if (cachedDb) return cachedDb;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }
  const client = postgres(url, { max: 10, idle_timeout: 20 });
  cachedDb = drizzle(client, { schema });
  return cachedDb;
}

export { schema };
