import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { db } from "../../../src/db/index";
import {
  users,
  products,
  sales,
  orders,
  reservations,
} from "../../../src/db/schema";

const N = Number(process.env.BUYERS ?? 1000);
const M = Number(process.env.STOCK ?? 100);
const BASE_URL = process.env.BASE_URL ?? "http://localhost:5000";
const AUTH_PREFIX = process.env.AUTH_PREFIX ?? "/api/v1/auth";
const CONCURRENCY = Number(process.env.AUTH_CONCURRENCY ?? 25);
const TEST_PASSWORD = process.env.LOADTEST_USER_PASSWORD ?? "LoadTest#1234";

type FixtureUser = {
  id: string;
  email: string;
  password: string;
  token: string;
};

async function dropDB() {
  await db.delete(orders);
  await db.delete(reservations);
  await db.delete(sales);
  await db.delete(products);
  await db.delete(users).where(eq(users.type, "USER"));
}

async function signupUser(
  email: string,
  password: string,
): Promise<FixtureUser> {
  const res = await fetch(`${BASE_URL}${AUTH_PREFIX}/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    throw new Error(`Signup failed (${res.status}): ${await res.text()}`);
  }

  const json = await res.json();
  const payload = json?.data ?? json;
  const token = payload?.accessToken ?? payload?.token;
  const id = payload?.user?.id ?? payload?.id;

  if (!id || !token) {
    throw new Error(`Unexpected signup response: ${JSON.stringify(json)}`);
  }

  return { id, email, password, token };
}

async function main() {
  await dropDB();

  const [admin] = await db
    .select()
    .from(users)
    .where(eq(users.type, "ADMIN"))
    .limit(1);

  if (!admin) {
    throw new Error("No ADMIN user found.");
  }

  const [product] = await db
    .insert(products)
    .values({ name: `Flash Product ${M}` })
    .returning();

  const now = new Date();
  const [sale] = await db
    .insert(sales)
    .values({
      authorId: admin.id,
      productId: product.id,
      originalStock: M,
      stock: M,
      startTime: new Date(now.getTime() - 60_000),
      endTime: new Date(now.getTime() + 60 * 60_000),
    })
    .returning();

  const emails = Array.from(
    { length: N },
    (_, i) => `buyer-${i}-${crypto.randomUUID()}@test.local`,
  );

  const seededUsers: FixtureUser[] = [];
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, emails.length) }, async () => {
      while (idx < emails.length) {
        const email = emails[idx++];
        seededUsers.push(await signupUser(email, TEST_PASSWORD));
      }
    }),
  );

  fs.writeFileSync(
    "fixture.json",
    JSON.stringify({ saleId: sale.id, stock: M, users: seededUsers }, null, 2),
  );

  console.log(`Seeded sale=${sale.id} stock=${M} buyers=${seededUsers.length}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
