// ✅ ডুপ্লিকেট ফিক্স (api): আগে এই দুটো কাজ একাধিক ফাইলে আলাদা আলাদা করে লেখা ছিল —
//   1) sha256 হ্যাশ: auth.service.ts-এ `sha256` আর payment.service.ts-এ `hashToken`-এর ভেতরে
//   2) ইমেইল normalize (`.toLowerCase().trim()`): auth / payment / letter service-এ ৭ জায়গায়
// এখন দুটোই এক জায়গায়; সবাই এখান থেকে ইমপোর্ট করে।
import { createHash } from "crypto";

/** স্ট্রিংয়ের sha256 হ্যাশ (hex) */
export const sha256Hex = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

/** ইমেইল তুলনা/সেভের আগে ছোট হাতের অক্ষর + দুই পাশের স্পেস বাদ */
export const normalizeEmail = (email: string): string =>
  email.toLowerCase().trim();
