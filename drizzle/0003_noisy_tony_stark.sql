CREATE TABLE "sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"original_stock" integer NOT NULL,
	"stock" integer NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"end_time" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_original_stock_positive" CHECK ("sales"."original_stock" > 0),
	CONSTRAINT "sales_stock_non_negative" CHECK ("sales"."stock" >= 0),
	CONSTRAINT "sales_stock_lte_original" CHECK ("sales"."stock" <= "sales"."original_stock"),
	CONSTRAINT "sales_valid_time_window" CHECK ("sales"."start_time" < "sales"."end_time")
);
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint

CREATE OR REPLACE FUNCTION enforce_sale_author_is_admin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  author_role user_type;
BEGIN
  SELECT type INTO author_role
  FROM users
  WHERE id = NEW.author_id;

  IF author_role IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'sales.author_id (%) must reference a user with type ADMIN', NEW.author_id;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER sales_author_must_be_admin_trg
BEFORE INSERT OR UPDATE OF author_id ON sales
FOR EACH ROW
EXECUTE FUNCTION enforce_sale_author_is_admin();--> statement-breakpoint

ALTER TABLE sales
  ADD CONSTRAINT sales_no_overlap_per_product
  EXCLUDE USING gist (
    product_id WITH =,
    tstzrange(start_time, end_time, '[]') WITH &&
  );