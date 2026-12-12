import { NextRequest } from "next/server";

// When behind an untrusted proxy, fall back to direct connection IP
// via header or connection info; for now, allow the rate limit to apply
// using a placeholder that triggers IP-based limiting.
export const clientIp = (req: NextRequest): string => {
  const forwarded = req.headers.get("x-forwarded-for");
  if (!forwarded) return "direct";

  // Use the first hop: when behind a trusted proxy, X-Forwarded-For lists the
  // original client first, then each proxy. Taking the last hop would let a
  // client append its own address to evade per-IP rate limits.
  const hops = forwarded.split(",").map((value) => value.trim()).filter(Boolean);
  return hops[0] ?? "direct";
};
