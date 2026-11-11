/**
 * Client-side helpers for the /api/v1/billing endpoints.
 * Uses apiFetch which auto-injects the Auth0 Bearer token.
 */
import { apiFetch } from "@/lib/api";
import { cacheBillingStatus, type BillingStatus } from "@/lib/billing-state";
export type { BillingStatus } from "@/lib/billing-state";

export async function fetchBillingStatus(): Promise<BillingStatus> {
  const status = await apiFetch<BillingStatus>("/billing/status");
  cacheBillingStatus(status);
  return status;
}

export async function createCheckoutSession(
  priceId: string,
  successUrl: string,
  cancelUrl: string
): Promise<string> {
  const data = await apiFetch<{ checkout_url: string }>("/billing/checkout", {
    method: "POST",
    body: JSON.stringify({ price_id: priceId, success_url: successUrl, cancel_url: cancelUrl }),
  });
  return data.checkout_url;
}

export async function createBoostPackCheckout(
  successUrl: string,
  cancelUrl: string
): Promise<string> {
  const data = await apiFetch<{ checkout_url: string }>("/billing/boost-pack/checkout", {
    method: "POST",
    body: JSON.stringify({ success_url: successUrl, cancel_url: cancelUrl }),
  });
  return data.checkout_url;
}

export async function createBillingPortalSession(returnUrl: string): Promise<string> {
  const data = await apiFetch<{ portal_url: string }>("/billing/portal", {
    method: "POST",
    body: JSON.stringify({ return_url: returnUrl }),
  });
  return data.portal_url;
}
