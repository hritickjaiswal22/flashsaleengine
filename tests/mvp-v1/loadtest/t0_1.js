// Reference - https://chat.deepseek.com/a/chat/s/555b5ae9-c10e-45ef-8840-28fb357131fe

import http from "k6/http";
import { check } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";

const fixture = JSON.parse(open("./fixture.json"));
const users = new SharedArray("users", () => fixture.users);

const BASE_URL = __ENV.BASE_URL || "http://localhost:3000";
const BUYERS = Number(__ENV.BUYERS || users.length);

// ---- Business outcome counters ---------------------------------------------
export const holdsAcquired = new Counter("holds_acquired");
export const holdsRejected = new Counter("holds_rejected");
export const confirmsSucceeded = new Counter("confirms_succeeded");

// ---- Per-endpoint latency trends -------------------------------------------
// (2) Total request duration
const holdLatencyMs = new Trend("hold_latency_ms", true);
const confirmLatencyMs = new Trend("confirm_latency_ms", true);

// (3) Time until request bytes actually hit the server:
//     blocked + connecting + tls_handshaking + sending
const holdTimeToServerMs = new Trend("hold_time_to_server_ms", true);
const confirmTimeToServerMs = new Trend("confirm_time_to_server_ms", true);

// (4) Server processing time proxy (TTFB)
const holdServerTimeMs = new Trend("hold_server_time_ms", true);
const confirmServerTimeMs = new Trend("confirm_server_time_ms", true);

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
    // Keep this so http_req_failed actually gets computed / tracked.
    // It will not be printed in the trimmed summary (see handleSummary).
    http_req_failed: ["rate<0.99"],
  },
  // Controls which stats are computed & emitted for every Trend metric.
  summaryTrendStats: [
    "avg",
    "min",
    "med",
    "max",
    "p(90)",
    "p(95)",
    "p(99)",
    "count",
  ],
};

function uuidv4() {
  const hex = "0123456789abcdef";
  let s = "";
  for (let i = 0; i < 32; i++) s += hex[Math.floor(Math.random() * 16)];
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-8${s.slice(17, 20)}-${s.slice(20)}`;
}

function recordTimings(res, latencyT, timeToServerT, serverTimeT) {
  latencyT.add(res.timings.duration);
  timeToServerT.add(
    res.timings.blocked +
      res.timings.connecting +
      (res.timings.tls_handshaking || 0) +
      res.timings.sending,
  );
  serverTimeT.add(res.timings.waiting);
}

export default function () {
  const user = users[(__VU - 1) % users.length];
  const idempotencyId = uuidv4();

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${user.token || ""}`,
    "x-user-id": user.id,
  };

  // ---------- HOLD ----------
  const holdRes = http.post(
    `${BASE_URL}/api/v1/reservations`,
    JSON.stringify({ saleId: fixture.saleId, quantity: 1, idempotencyId }),
    { headers, tags: { endpoint: "hold" } },
  );

  recordTimings(holdRes, holdLatencyMs, holdTimeToServerMs, holdServerTimeMs);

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

  // ---------- CONFIRM ----------
  const confirmRes = http.post(
    `${BASE_URL}/api/v1/reservations/${reservationId}/confirm`,
    JSON.stringify({ saleId: fixture.saleId, idempotencyId }),
    { headers, tags: { endpoint: "confirm" } },
  );

  recordTimings(
    confirmRes,
    confirmLatencyMs,
    confirmTimeToServerMs,
    confirmServerTimeMs,
  );

  if (confirmRes.status === 200 || confirmRes.status === 201) {
    confirmsSucceeded.add(1);
  }
}

// ---- Trim the summary to ONLY the metrics we care about --------------------
export function handleSummary(data) {
  const summaryFile = __ENV.SUMMARY_FILE || "summary.json";

  const keepMetrics = [
    // concurrency / sanity
    "vus_max",
    "iterations",
    "http_reqs",
    "checks",
    // business outcomes (hold: acquired + rejected must sum to VUs)
    "holds_acquired",
    "holds_rejected",
    "confirms_succeeded",
    // hold endpoint
    "hold_latency_ms",
    "hold_time_to_server_ms",
    "hold_server_time_ms",
    // confirm endpoint
    "confirm_latency_ms",
    "confirm_time_to_server_ms",
    "confirm_server_time_ms",
  ];

  const metrics = {};
  for (const name of keepMetrics) {
    if (data.metrics[name]) metrics[name] = data.metrics[name];
  }

  const trimmed = {
    root_group: {
      checks: data.root_group?.checks ?? {},
    },
    metrics,
  };

  return {
    // Writes the trimmed summary to the file named by SUMMARY_FILE
    [summaryFile]: JSON.stringify(trimmed, null, 2) + "\n",
    // Silence the noisy default dump on stdout
    stdout: "",
  };
}
