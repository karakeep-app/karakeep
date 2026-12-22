import http from "node:http";

const PORT = Number(process.env.PORT ?? 12113);
const UPSTREAM_URL = process.env.STRIPE_MOCK_URL ?? "http://stripe-mock:12111";

/**
 * Thin stateful proxy in front of stripe/stripe-mock.
 *
 * Every Stripe API request is forwarded to stripe-mock so request validation,
 * auth headers, API version handling, and OpenAPI-generated response schemas
 * are exercised for real. Only the pieces stripe-mock cannot represent because
 * it is stateless are layered on top:
 *  - tracking customer IDs created via POST /v1/customers
 *  - recording requests so tests can assert sent parameters and headers
 *  - returning per-customer subscription state on GET /v1/subscriptions and
 *    GET/POST/DELETE /v1/subscriptions/:id (hydrated from stripe-mock's own
 *    Subscription fixture)
 *  - returning per-invoice state on GET /v1/invoices/:id and
 *    GET /v1/invoice_payments (hydrated from stripe-mock's own fixtures)
 *  - distinct default prices for monthly vs yearly test price IDs
 */

/** @type {Map<string, string>} */
const customersByEmail = new Map();
/** @type {Map<string, string>} */
const customersByUserId = new Map();
/** @type {Map<string, Array<{
 *   id: string;
 *   status: string;
 *   cancel_at_period_end?: boolean;
 *   priceId?: string;
 *   current_period_start?: number;
 *   current_period_end?: number;
 *   trial_end?: number | null;
 *   metadata?: Record<string, string>;
 * }>>} */
const subscriptionsByCustomer = new Map();
/** @type {Map<string, {
 *   id: string;
 *   status: string;
 *   amount_paid: number;
 *   payment_intent?: string;
 *   refunded?: boolean;
 *   amount_refunded?: number;
 *   disputed?: boolean;
 * }>} */
const invoicesById = new Map();
/** @type {Map<string, string>} */
const invoiceIdByPaymentIntent = new Map();
/** @type {Map<string, { unit_amount?: number; currency?: string; interval?: string }>} */
const priceOverrides = new Map([
  [
    "price_monthly_test",
    { unit_amount: 400, currency: "usd", interval: "month" },
  ],
  [
    "price_yearly_test",
    { unit_amount: 4000, currency: "usd", interval: "year" },
  ],
]);
/** @type {Array<{
 *   method: string;
 *   path: string;
 *   query: Record<string, string>;
 *   form: Record<string, string>;
 *   customer: string | null;
 *   idempotencyKey: string | null;
 * }>} */
const recordedRequests = [];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, payload, isHead = false) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(isHead ? undefined : body);
}

async function handleControlRequest(req, res, url) {
  const isHead = req.method === "HEAD";

  if ((req.method === "GET" || isHead) && url.pathname === "/__test/health") {
    try {
      const upstream = await fetch(`${UPSTREAM_URL}/v1/prices/price_health`, {
        headers: { authorization: "Bearer sk_test_health" },
      });
      return sendJson(
        res,
        upstream.ok ? 200 : 503,
        { ok: upstream.ok },
        isHead,
      );
    } catch (error) {
      return sendJson(res, 503, { ok: false, error: String(error) }, isHead);
    }
  }

  if (req.method === "GET" && url.pathname === "/__test/customer") {
    const email = url.searchParams.get("email")?.toLowerCase();
    const userId = url.searchParams.get("userId");
    const customerId =
      (email ? customersByEmail.get(email) : undefined) ??
      (userId ? customersByUserId.get(userId) : undefined);

    if (!customerId) {
      return sendJson(res, 404, { error: "Customer not found" });
    }
    return sendJson(res, 200, { customerId });
  }

  if (req.method === "GET" && url.pathname === "/__test/requests") {
    const customer = url.searchParams.get("customer");
    const reqPath = url.searchParams.get("path");
    const method = url.searchParams.get("method");
    const filtered = recordedRequests.filter((entry) => {
      if (customer && entry.customer !== customer) return false;
      if (reqPath && entry.path !== reqPath) return false;
      if (method && entry.method !== method) return false;
      return true;
    });
    return sendJson(res, 200, { requests: filtered });
  }

  const subMatch = url.pathname.match(
    /^\/__test\/customers\/([^/]+)\/subscriptions$/,
  );
  if (req.method === "PUT" && subMatch) {
    const customerId = decodeURIComponent(subMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf-8"));
    subscriptionsByCustomer.set(customerId, body.subscriptions ?? []);
    return sendJson(res, 200, { ok: true });
  }

  const invoiceMatch = url.pathname.match(/^\/__test\/invoices\/([^/]+)$/);
  if (req.method === "PUT" && invoiceMatch) {
    const invoiceId = decodeURIComponent(invoiceMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf-8"));
    const record = {
      id: invoiceId,
      status: body.status ?? "paid",
      amount_paid: body.amount_paid ?? 400,
      payment_intent: body.payment_intent,
      refunded: Boolean(body.refunded),
      amount_refunded: body.amount_refunded,
      disputed: Boolean(body.disputed),
    };
    invoicesById.set(invoiceId, record);
    if (record.payment_intent) {
      invoiceIdByPaymentIntent.set(record.payment_intent, invoiceId);
    }
    return sendJson(res, 200, { ok: true });
  }

  const priceMatch = url.pathname.match(/^\/__test\/prices\/([^/]+)$/);
  if (req.method === "PUT" && priceMatch) {
    const priceId = decodeURIComponent(priceMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf-8"));
    priceOverrides.set(priceId, body);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: "Unknown control endpoint" });
}

function hydrateSubscription(template, customerId, override) {
  const nowSec = Math.floor(Date.now() / 1000);
  const sub = structuredClone(template);
  sub.id = override.id;
  sub.customer = customerId;
  sub.status = override.status;
  sub.cancel_at_period_end = override.cancel_at_period_end ?? false;
  sub.trial_end = override.trial_end ?? null;
  sub.metadata = { ...(override.metadata ?? {}) };
  if (sub.items?.data?.[0]) {
    if (override.priceId) {
      sub.items.data[0].price.id = override.priceId;
    }
    sub.items.data[0].current_period_start =
      override.current_period_start ?? nowSec;
    sub.items.data[0].current_period_end =
      override.current_period_end ?? nowSec + 30 * 24 * 60 * 60;
  }
  return sub;
}

function findTrackedSubscription(subId) {
  for (const [customerId, subs] of subscriptionsByCustomer.entries()) {
    const sub = subs.find((item) => item.id === subId);
    if (sub) {
      return { customerId, sub };
    }
  }
  return null;
}

function hydrateInvoicePayment(template, inv, byPaymentIntent) {
  const ip = structuredClone(template);
  ip.invoice = inv.id;
  ip.status = inv.status === "paid" ? "paid" : "open";
  ip.amount_paid = inv.amount_paid;
  if (byPaymentIntent) {
    ip.payment = {
      type: "payment_intent",
      payment_intent: inv.payment_intent ?? null,
    };
  } else {
    const templateCharge = ip.payment?.charge ?? {
      id: `ch_${inv.id}`,
      object: "charge",
    };
    ip.payment = {
      type: "charge",
      charge: {
        ...templateCharge,
        refunded: Boolean(inv.refunded),
        amount_refunded:
          inv.amount_refunded ?? (inv.refunded ? inv.amount_paid : 0),
        disputed: Boolean(inv.disputed),
      },
    };
  }
  return ip;
}

async function handleStripeRequest(req, res, url) {
  const rawBody = await readBody(req);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (
      value === undefined ||
      key.toLowerCase() === "host" ||
      key.toLowerCase() === "content-length"
    ) {
      continue;
    }
    headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }

  const upstreamRes = await fetch(`${UPSTREAM_URL}${req.url}`, {
    method: req.method,
    headers,
    body:
      req.method === "GET" || req.method === "HEAD" || rawBody.length === 0
        ? undefined
        : rawBody,
  });

  const upstreamText = await upstreamRes.text();
  const contentType = upstreamRes.headers.get("content-type") ?? "";
  if (!upstreamRes.ok || !contentType.includes("application/json")) {
    res.writeHead(upstreamRes.status, {
      "content-type": contentType || "text/plain",
    });
    res.end(upstreamText);
    return;
  }

  let data = JSON.parse(upstreamText);
  const form = req.headers["content-type"]?.includes(
    "application/x-www-form-urlencoded",
  )
    ? Object.fromEntries(new URLSearchParams(rawBody.toString("utf-8")))
    : {};

  let recordedCustomer =
    form.customer ?? url.searchParams.get("customer") ?? null;

  if (req.method === "POST" && url.pathname === "/v1/customers") {
    const customerId = data.id;
    recordedCustomer = customerId;
    if (form.email) {
      customersByEmail.set(form.email.toLowerCase(), customerId);
    }
    if (form["metadata[userId]"]) {
      customersByUserId.set(form["metadata[userId]"], customerId);
    }
    if (!subscriptionsByCustomer.has(customerId)) {
      subscriptionsByCustomer.set(customerId, []);
    }
  } else if (req.method === "GET" && url.pathname.startsWith("/v1/prices/")) {
    const priceId = decodeURIComponent(
      url.pathname.slice("/v1/prices/".length),
    );
    const override = priceOverrides.get(priceId);
    if (override) {
      if (override.unit_amount !== undefined) {
        data.unit_amount = override.unit_amount;
      }
      if (override.currency !== undefined) {
        data.currency = override.currency;
      }
      if (override.interval !== undefined && data.recurring) {
        data.recurring.interval = override.interval;
      }
    }
  } else if (req.method === "GET" && url.pathname === "/v1/subscriptions") {
    const customerId = url.searchParams.get("customer");
    if (customerId && data.data?.[0]) {
      const template = data.data[0];
      const overrides = subscriptionsByCustomer.get(customerId) ?? [];
      data.data = overrides.map((override) =>
        hydrateSubscription(template, customerId, override),
      );
    }
  } else if (
    req.method === "GET" &&
    url.pathname.startsWith("/v1/subscriptions/")
  ) {
    const subId = decodeURIComponent(
      url.pathname.slice("/v1/subscriptions/".length),
    );
    const tracked = findTrackedSubscription(subId);
    if (tracked) {
      recordedCustomer = tracked.customerId;
      data = hydrateSubscription(data, tracked.customerId, tracked.sub);
    }
  } else if (
    req.method === "POST" &&
    url.pathname.startsWith("/v1/subscriptions/")
  ) {
    const subId = decodeURIComponent(
      url.pathname.slice("/v1/subscriptions/".length),
    );
    const tracked = findTrackedSubscription(subId);
    if (tracked) {
      recordedCustomer = tracked.customerId;
      if (form.cancel_at_period_end !== undefined) {
        tracked.sub.cancel_at_period_end = form.cancel_at_period_end === "true";
      }
      if (form.trial_end !== undefined) {
        const parsedTrialEnd = Number(form.trial_end);
        if (Number.isFinite(parsedTrialEnd)) {
          tracked.sub.trial_end = parsedTrialEnd;
          if (tracked.sub.status === "active") {
            tracked.sub.status = "trialing";
          }
        }
      }
      for (const [key, value] of Object.entries(form)) {
        const metaMatch = key.match(/^metadata\[(.+)\]$/);
        if (metaMatch) {
          tracked.sub.metadata = {
            ...(tracked.sub.metadata ?? {}),
            [metaMatch[1]]: value,
          };
        }
      }
      data = hydrateSubscription(data, tracked.customerId, tracked.sub);
    }
  } else if (
    req.method === "DELETE" &&
    url.pathname.startsWith("/v1/subscriptions/")
  ) {
    const subId = decodeURIComponent(
      url.pathname.slice("/v1/subscriptions/".length),
    );
    const tracked = findTrackedSubscription(subId);
    if (tracked) {
      recordedCustomer = tracked.customerId;
      tracked.sub.status = "canceled";
      data = hydrateSubscription(data, tracked.customerId, tracked.sub);
    }
  } else if (req.method === "GET" && url.pathname.startsWith("/v1/invoices/")) {
    const invoiceId = decodeURIComponent(
      url.pathname.slice("/v1/invoices/".length),
    );
    const inv = invoicesById.get(invoiceId);
    if (inv) {
      data.id = inv.id;
      data.status = inv.status;
      data.amount_paid = inv.amount_paid;
    }
  } else if (req.method === "GET" && url.pathname === "/v1/invoice_payments") {
    const template = data.data?.[0];
    const paymentIntentParam = url.searchParams.get("payment[payment_intent]");
    const invoiceParam = url.searchParams.get("invoice");
    if (template && paymentIntentParam) {
      const invoiceId = invoiceIdByPaymentIntent.get(paymentIntentParam);
      const inv = invoiceId ? invoicesById.get(invoiceId) : undefined;
      data.data = inv ? [hydrateInvoicePayment(template, inv, true)] : [];
    } else if (template && invoiceParam) {
      const inv = invoicesById.get(invoiceParam);
      data.data = inv ? [hydrateInvoicePayment(template, inv, false)] : [];
    }
  }

  const rawIdempotency = req.headers["idempotency-key"];
  recordedRequests.push({
    method: req.method ?? "GET",
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    form,
    customer: recordedCustomer,
    idempotencyKey: typeof rawIdempotency === "string" ? rawIdempotency : null,
  });

  sendJson(res, upstreamRes.status, data);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`,
    );
    if (url.pathname.startsWith("/__test/")) {
      await handleControlRequest(req, res, url);
    } else {
      await handleStripeRequest(req, res, url);
    }
  } catch (error) {
    console.error("stripe-proxy error:", error);
    sendJson(res, 500, { error: String(error) });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`stripe-proxy listening on 0.0.0.0:${PORT} -> ${UPSTREAM_URL}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
