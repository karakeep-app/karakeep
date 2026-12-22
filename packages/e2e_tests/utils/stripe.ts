import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const composeDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export const STRIPE_WEBHOOK_SECRET = "whsec_karakeep_e2e";
export const STRIPE_MONTHLY_PRICE_ID = "price_monthly_test";
export const STRIPE_YEARLY_PRICE_ID = "price_yearly_test";
export const FREE_QUOTA_BOOKMARK_LIMIT = 2;
export const FREE_QUOTA_ASSET_SIZE_BYTES = 1024;

export interface MockStripeSubscription {
  id: string;
  status:
    | "active"
    | "canceled"
    | "past_due"
    | "unpaid"
    | "incomplete"
    | "trialing"
    | "incomplete_expired"
    | "paused";
  cancel_at_period_end?: boolean;
  priceId?: string;
  current_period_start?: number;
  current_period_end?: number;
  trial_end?: number | null;
  metadata?: Record<string, string>;
}

export interface MockStripeInvoice {
  status?: "paid" | "open" | "void" | "draft" | "uncollectible";
  amount_paid?: number;
  payment_intent?: string;
  refunded?: boolean;
  amount_refunded?: number;
  disputed?: boolean;
}

export interface RecordedStripeRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  form: Record<string, string>;
  customer: string | null;
  idempotencyKey: string | null;
}

export function signStripeWebhookPayload(
  payload: string,
  secret = STRIPE_WEBHOOK_SECRET,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

export function buildStripeEvent(
  type: string,
  object: Record<string, unknown>,
) {
  return {
    id: `evt_${crypto.randomBytes(8).toString("hex")}`,
    object: "event",
    api_version: "2025-06-30.basil",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    type,
    data: {
      object,
    },
  };
}

export async function sendStripeWebhook(
  port: number,
  event: Record<string, unknown>,
  options: {
    secret?: string;
    signature?: string | null;
    rawPayload?: string;
  } = {},
) {
  const payload = options.rawPayload ?? JSON.stringify(event);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.signature !== null) {
    headers["stripe-signature"] =
      options.signature ??
      signStripeWebhookPayload(
        payload,
        options.secret ?? STRIPE_WEBHOOK_SECRET,
      );
  }
  return fetch(`http://localhost:${port}/api/webhooks/stripe`, {
    method: "POST",
    headers,
    body: payload,
  });
}

export async function getStripeCustomerId(
  stripeProxyPort: number,
  lookup: { email?: string; userId?: string },
): Promise<string> {
  const params = new URLSearchParams();
  if (lookup.email) params.set("email", lookup.email);
  if (lookup.userId) params.set("userId", lookup.userId);
  const res = await fetch(
    `http://localhost:${stripeProxyPort}/__test/customer?${params.toString()}`,
  );
  if (!res.ok) {
    throw new Error(
      `Failed to look up Stripe customer (${res.status}): ${await res.text()}`,
    );
  }
  const data = (await res.json()) as { customerId: string };
  return data.customerId;
}

export async function setCustomerSubscriptions(
  stripeProxyPort: number,
  customerId: string,
  subscriptions: MockStripeSubscription[],
): Promise<void> {
  const res = await fetch(
    `http://localhost:${stripeProxyPort}/__test/customers/${encodeURIComponent(customerId)}/subscriptions`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriptions }),
    },
  );
  if (!res.ok) {
    throw new Error(
      `Failed to set customer subscriptions (${res.status}): ${await res.text()}`,
    );
  }
}

export async function setMockInvoice(
  stripeProxyPort: number,
  invoiceId: string,
  invoice: MockStripeInvoice,
): Promise<void> {
  const res = await fetch(
    `http://localhost:${stripeProxyPort}/__test/invoices/${encodeURIComponent(invoiceId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invoice),
    },
  );
  if (!res.ok) {
    throw new Error(
      `Failed to set mock invoice (${res.status}): ${await res.text()}`,
    );
  }
}

export async function getStripeRequests(
  stripeProxyPort: number,
  filter: { customer?: string; path?: string; method?: string } = {},
): Promise<RecordedStripeRequest[]> {
  const params = new URLSearchParams();
  if (filter.customer) params.set("customer", filter.customer);
  if (filter.path) params.set("path", filter.path);
  if (filter.method) params.set("method", filter.method);
  const res = await fetch(
    `http://localhost:${stripeProxyPort}/__test/requests?${params.toString()}`,
  );
  if (!res.ok) {
    throw new Error(
      `Failed to fetch recorded Stripe requests (${res.status}): ${await res.text()}`,
    );
  }
  const data = (await res.json()) as { requests: RecordedStripeRequest[] };
  return data.requests;
}

/**
 * Backdates `referrals.eligibleAt` in web-billing's SQLite DB for a specific
 * referred user so the running ReferralRewardWorker processes the mature
 * reward without waiting 14 days.
 */
export function maturePendingReferral(referredUserId: string): void {
  const script = `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/tmp/db.db");
    const pastSec = Math.floor(Date.now() / 1000) - 60;
    const res = db
      .prepare("UPDATE referrals SET eligibleAt = ? WHERE referredUserId = ? AND status = 'pending_hold'")
      .run(pastSec, process.argv[1]);
    if (res.changes !== 1) {
      throw new Error("Expected 1 pending_hold referral for user " + process.argv[1] + ", updated " + res.changes);
    }
  `;
  execFileSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "web-billing",
      "node",
      "-e",
      script,
      referredUserId,
    ],
    { cwd: composeDir, stdio: "pipe" },
  );
}

export function addMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = date.getUTCSeconds();
  const ms = date.getUTCMilliseconds();

  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(
    Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms),
  );
}
