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

async function dropDB() {
  await db.delete(orders);
  await db.delete(reservations);
  await db.delete(sales);
  await db.delete(products);
  await db.delete(users).where(eq(users.type, "USER"));
}

async function main() {
  await dropDB();

  const [admin] = await db
    .select()
    .from(users)
    .where(eq(users.type, "ADMIN"))
    .limit(1);

  if (!admin) {
    throw new Error(
      "No ADMIN user found. Seed an ADMIN user before running T0.1.",
    );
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

  const batchSize = 1000;
  const seededUsers: { id: string; email: string }[] = [];

  for (let i = 0; i < N; i += batchSize) {
    // instead of direct db insert hit signin endpoint and store id,email,password and token
    const chunk = Array.from(
      { length: Math.min(batchSize, N - i) },
      (_, j) => ({
        email: `buyer-${i + j}-${crypto.randomUUID()}@test.local`,
        password: "hashed-or-test-password",
        type: "USER" as const,
      }),
    );
    const inserted = await db.insert(users).values(chunk).returning({
      id: users.id,
      email: users.email,
    });
    seededUsers.push(...inserted);
  }

  fs.writeFileSync(
    "fixture.json",
    JSON.stringify({ saleId: sale.id, stock: M, users: seededUsers }, null, 2),
  );
  console.log(`Seeded sale=${sale.id} stock=${M} buyers=${seededUsers.length}`);
  process.exit(0);
}

main();
