import {
  check,
  pgEnum,
  pgTable,
  text,
  uuid,
  varchar,
  timestamp,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const userTypeEnum = pgEnum("user_type", ["ADMIN", "USER"]);

export const reservationStatusEnum = pgEnum("reservation_status", [
  "PENDING",
  "SUCCESS",
  "FAILED",
  "EXPIRED",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  password: text("password").notNull(),
  type: userTypeEnum("type").notNull().default("USER"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export const products = pgTable("products", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export const sales = pgTable(
  "sales",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    originalStock: integer("original_stock").notNull(),
    stock: integer("stock").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("sales_original_stock_positive", sql`${table.originalStock} > 0`),
    check("sales_stock_non_negative", sql`${table.stock} >= 0`),
    check(
      "sales_stock_lte_original",
      sql`${table.stock} <= ${table.originalStock}`,
    ),
    check(
      "sales_valid_time_window",
      sql`${table.startTime} < ${table.endTime}`,
    ),
  ],
);

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    status: reservationStatusEnum("status").notNull().default("PENDING"),
    idempotencyKey: uuid("idempotency_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("reservations_quantity_positive", sql`${table.quantity} > 0`),
    // Prevents multiple active/completed holds per user on the same sale
    uniqueIndex("reservations_active_or_success_unique")
      .on(table.saleId, table.userId)
      .where(sql`${table.status} IN ('PENDING', 'SUCCESS')`),
    // Supports expiry sweeper queries for pending holds
    index("reservations_pending_expires_at_idx")
      .on(table.expiresAt)
      .where(sql`${table.status} = 'PENDING'`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reservationId: uuid("reservation_id")
      .notNull()
      .unique()
      .references(() => reservations.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("orders_quantity_positive", sql`${table.quantity} > 0`),
    uniqueIndex("orders_sale_user_unique").on(table.saleId, table.userId),
    index("orders_user_created_id_idx").on(
      table.userId,
      table.createdAt,
      table.id,
    ),
  ],
);

// Optional: inferred TypeScript types
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserType = (typeof userTypeEnum.enumValues)[number]; // "ADMIN" | "USER"

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;

export type Reservation = typeof reservations.$inferSelect;
export type NewReservation = typeof reservations.$inferInsert;
export type ReservationStatus =
  (typeof reservationStatusEnum.enumValues)[number];

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
