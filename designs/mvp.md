# Schema Design and design solution without Redis

```
ENUM USER_TYPE = "ADMIN" | "USER"

ENUM RESERVATION_STATUS = "PENDING" | "SUCCESS" | "FAILED" | "EXPIRED" (Where all status except "PENDING" are terminal and cannot be reverted)

users {
    id: UUID (pk)
    email: VARCHAR(255) (unique)
    password: TEXT (encrypted)
    type: USER_TYPE
}

products {
    id: UUID (pk)
    name: VARCHAR(255)
    description: text (nullable)
}

sales {
    id: UUID (pk)
    author_id: UUID (fk, can only be an admin type)
    product_id: UUID (fk)
    original_stock: INTEGER (positive only > 0)
    stock: INTEGER (>= 0)
    start_time: TIMESTAMPTZ
    end_time: TIMESTAMPTZ

    (start_time < end_time)
    CHECK (stock <= original_stock)
}

reservations {
    id: UUID (pk)
    sale_id: UUID (fk)
    user_id: UUID (fk)
    quantity: INTEGER (> 0)
    expires_at: TIMESTAMPTZ
    status: RESERVATION_STATUS
    idempotency_key: UUID (unique)

    (sale_id,user_id) with status="PENDING" or status "SUCCESS" -> unique to prevent a user creating multiple holds
    1 partial index on reservations (expires_at) where status = "PENDING"
}

orders {
    id: UUID (pk)
    reservation_id: UUID (fk, unique)
    user_id: UUID (fk)
    sale_id: UUID (fk)
    quantity: INTEGER (> 0)

    (sale_id,user_id) unique
    Index on (user_id, created_at, id)
}

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE sales
  ADD CONSTRAINT sales_valid_time_window
  CHECK (start_time < end_time);

ALTER TABLE sales
  ADD CONSTRAINT sales_no_overlap_per_product
  EXCLUDE USING gist (
    product_id WITH =,
    tstzrange(start_time, end_time, '[]') WITH &&
  );

Assume all the keys mentioned above are non-nullish unless explicitly listed. And created_at and updated_at fields for all tables
```

```
For USER signup

POST /users {
    email
    password
}
```

```
For creating products ADMIN only

POST /products {
    name
}
```

```
For sale creation

POST /sales {
    product_id
    stock
    start_time
    end_time
}

Middleware checks on JWT and user type = ADMIN only and stock > 0 and end_time > start_time
```

```
For reserving or creating a hold

POST /reservations {
    saleId
    idempotencyKey (client-side generated)
    quantity
}
userId from JWT

---

- Request reaches the server
- Generate a UUID v7 for reservationID
- Push a job in an async worker to reconcile after 5 mins pushing all the necessary info
- Start a transaction
    - UPDATE sales SET stock = stock - reqQuantity WHERE sales.id = reqSaleId AND sales.stock - reqQuantity >= 0 AND start_time <= NOW() AND end_time >= NOW();
    - Check if the number of rows affected in above operation
        - if 0 ROLLBACK and return ROLLBACK code
        - if 1 continue
    - Insert a row in reservations table , expires_at = NOW() + 5 mins and status = PENDING and other info
- End transaction
- Check if ROLLBACK code was returned
    - if yes then cancel above job and return appropriate reason stock-out, sale not found or inactive sale.
    - else continue
- Return success response with reservationID
```

```
For successful orders

POST /reservations/{reservationID}/confirm {
    idempotencyKey
    sale_id
}
userId from JWT

---

- Request reaches the server
- Start a transaction
    - UPDATE reservations SET reservations.status = SUCCESS WHERE reservations.id = reqReservationID AND reservations.status = PENDING AND NOW < reservations.expires_at AND reservations.idempotency_key = reqIdempotencyKey AND reservations.sale_id = reqSale_id AND reservations.user_id = reqUser_id
    - INSERT a row in orders table
- End the transaction (if any of the above updates fails or does not update or insert then abort and return with appropriate message)
- Cancel the reconciliation job of the worker using reservationID
```

```
For failed orders

POST /reservations/{id}/cancel {
    reservationID
    idempotencyKey
    sale_id
}
userId from JWT

---

- Request reaches the server
- Start a transaction
    - UPDATE reservations SET reservations.status = FAILED WHERE reservations.id = reqReservationID AND reservations.status = PENDING AND reservations.idempotency_key = reqIdempotencyKey AND reservations.sale_id = reqSale_id AND reservations.user_id = reqUser_id
    - UPDATE sales SET sales.quantity += reservations.quantity (whatever quantity was reserved) WHERE sales.sale_id = reqSale_id
- End the transaction (if any of the above updates fails then abort and return with appropriate message)
- Cancel the reconciliation job of the worker using reservationID
```

```
The async worker has reservationId, user_id, sale_id, quantity

- START a transaction
    - UPDATE reservations SET reservations.status = EXPIRED WHERE reservations.id = abovedReservationID AND status = "PENDING"
    - UPDATE sales SET sales.stock += quantity or reservations.stock
- END the transaction (if any of the above updates fails then abort and return with appropriate message)
```

```
DB-polling sweeper which will handle failed clean-ups of failed async jobs (production hardening)

BEGIN;

WITH expired_reservations AS (
    UPDATE reservations
    SET status = 'EXPIRED'
    WHERE id IN (
        SELECT id
        FROM reservations
        WHERE status = 'PENDING'
          AND expires_at <= NOW()
        FOR UPDATE SKIP LOCKED
    )
    RETURNING id, sale_id, user_id, quantity
),
restored_quantities AS (
    SELECT
        sale_id,
        SUM(quantity) AS total_quantity
    FROM expired_reservations
    GROUP BY sale_id
)
UPDATE sales AS s
SET stock = s.stock + r.total_quantity
FROM restored_quantities AS r
WHERE s.id = r.sale_id
RETURNING s.id AS sale_id, s.stock AS new_stock, r.total_quantity AS restored_quantity;

COMMIT;

```

```
For Order history

GET /orders?cursor={val}
```

The architecture relies upon usage of statuses, transactions and SQL column constraints, async workers and Postgres features to support backend for a flash sale engine which supports idempotency , zero-overselling , safe against concurrent requests and async workers are retriable and idempotent

# References

- https://chat.deepseek.com/a/chat/s/4c26b588-915f-4487-b679-f4a0a51fe93a
- https://chat.deepseek.com/a/chat/s/623057c0-e191-428c-8b37-2c8a75510d64
- Testing - https://chat.deepseek.com/a/chat/s/47bee79c-bddd-4295-8446-c5786f8ebac8, https://chat.deepseek.com/a/chat/s/e016c583-7679-430f-bed4-d372c176338e
