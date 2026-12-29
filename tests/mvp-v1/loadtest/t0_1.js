import http from "k6/http";
import { check } from "k6";
import { SharedArray } from "k6/data";
import { Counter } from "k6/metrics";

const fixture = JSON.parse(open("./fixture.json"));
const users = new SharedArray("users", () => fixture.users);

const BASE_URL = __ENV.BASE_URL || "http://localhost:3000";
const BUYERS = Number(__ENV.BUYERS || users.length);

export const holdsAcquired = new Counter("holds_acquired");
export const holdsRejected = new Counter("holds_rejected");
export const confirmsSucceeded = new Counter("confirms_succeeded");

export const options = {
  scenarios: {
    flash_burst: {
      executor: "per-vu-iterations",
      vus: BUYERS,
      iterations: 1,
      maxDuration: "2m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.99"], // 409s on sold-out buyers are expected; 5xx should be near 0
  },
};

function uuidv4() {
  // Deterministic-enough per-VU UUID format for k6 JS runtime
  const hex = "0123456789abcdef";
  let s = "";
  for (let i = 0; i < 32; i++) {
    s += hex[Math.floor(Math.random() * 16)];
  }
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-8${s.slice(17, 20)}-${s.slice(20)}`;
}

export default function () {
  const user = users[(__VU - 1) % users.length];
  const idempotencyId = uuidv4();

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${user.token || ""}`,
    "x-user-id": user.id, // swap to your authMiddleware's expected header if needed
  };

  const holdRes = http.post(
    `${BASE_URL}/api/v1/reservations`,
    JSON.stringify({
      saleId: fixture.saleId,
      quantity: 1,
      idempotencyId,
    }),
    { headers, tags: { endpoint: "hold" } },
  );

  const holdOk = check(holdRes, {
    "hold is 200/201 or 409": (r) => [200, 201, 409].includes(r.status),
  });

  if (!holdOk || holdRes.status === 409) {
    holdsRejected.add(1);
    return;
  }

  holdsAcquired.add(1);

  const body = holdRes.json();
  const reservationId = body?.data?.reservationId || body?.data?.id;
  if (!reservationId) return;

  const confirmRes = http.post(
    `${BASE_URL}/api/v1/reservations/${reservationId}/confirm`,
    JSON.stringify({
      saleId: fixture.saleId,
      idempotencyId,
    }),
    { headers, tags: { endpoint: "confirm" } },
  );

  if (confirmRes.status === 200 || confirmRes.status === 201) {
    confirmsSucceeded.add(1);
  }
}
