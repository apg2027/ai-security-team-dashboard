"use client";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useSearchParams, useRouter } from "next/navigation";
import { createCheckoutSession } from "@/lib/billing";

const PRICE_MAP: Record<string, Record<string, string>> = {
  pro: {
    monthly: process.env.NEXT_PUBLIC_PRICE_PRO_MONTHLY ?? "",
  },
  pro_unlimited: {
    monthly: process.env.NEXT_PUBLIC_PRICE_UNLIMITED_MONTHLY ?? "",
  },
};

export function usePostLoginCheckout() {
  const { isAuthenticated } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    if (!isAuthenticated) return;
    const plan = searchParams.get("plan");
    if (!plan) return;

    const priceId = PRICE_MAP[plan]?.monthly;
    if (!priceId) return;

    // createCheckoutSession uses apiFetch which auto-injects the token
    createCheckoutSession(
      priceId,
      `${window.location.origin}/settings/billing?checkout=success`,
      `${window.location.origin}/pricing`
    ).then((url) => {
      window.location.href = url;
    }).catch((err) => {
      console.error("Checkout session creation failed:", err);
      // Redirect to pricing so user can try again
      router.push("/pricing?error=checkout_failed");
    });
  }, [isAuthenticated, searchParams, router]);
}
