// প্রতিটি চিঠির মূল্য ও সময়সীমা — একমাত্র source of truth।
// ক্লায়েন্ট শুধু `years` পাঠায়, দাম সবসময় সার্ভারে হিসাব হয়।
// নিয়ম: ২ বছর পর্যন্ত ফ্রি; তার বেশি হলে ওই চিঠির জন্য একবার পেমেন্ট (অ্যাকাউন্ট ছাড়াও চলে)।
export const FREE_YEARS = 2;
export const MIN_PAID_YEARS = 3;
export const MAX_PAID_YEARS = 10;

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const YEAR_MS = 365.25 * ONE_DAY_MS;

// ক্লায়েন্ট ও সার্ভারের তারিখ হিসাবে কয়েক ঘণ্টার ফারাক (টাইমজোন, calendar-year) সামলাতে ১ দিনের tolerance
export const DATE_TOLERANCE_MS = ONE_DAY_MS;

// ✅ ডুপ্লিকেট ফিক্স: `FREE_YEARS * YEAR_MS + (১ দিন)` হিসাবটা আগে letter.service.ts-এ `FREE_MAX_MS` নামে
// আলাদা করে লেখা ছিল, আর এখানে isPaidDelivery-তে আবার। এখন একটাই কনস্ট্যান্ট — দুই জায়গা কখনো আলাদা হয়ে যাবে না।
export const FREE_MAX_MS = FREE_YEARS * YEAR_MS + DATE_TOLERANCE_MS;

// ২ বছরের বেশি দূরের ডেলিভারি = পেইড চিঠি
export function isPaidDelivery(deliverAt: Date, now: number = Date.now()): boolean {
  return deliverAt.getTime() > now + FREE_MAX_MS;
}

// কেনা `years` এই ডেলিভারি তারিখ কভার করে কি না
export function coversDelivery(
  paidYears: number,
  deliverAt: Date,
  now: number = Date.now(),
): boolean {
  return deliverAt.getTime() <= now + paidYears * YEAR_MS + DATE_TOLERANCE_MS;
}

// Year 3 -> $2.99, Year 4 -> $3.99, ..., Year 10 -> $9.99 (frontend pricing-section-এর সাথে মিলানো)
export function getLetterPriceCents(years: number): number {
  const clamped = Math.min(Math.max(years, MIN_PAID_YEARS), MAX_PAID_YEARS);
  return clamped * 100 - 1;
}

export const PADDLE_API_URLS = {
  sandbox: 'https://sandbox-api.paddle.com',
  production: 'https://api.paddle.com',
} as const;

// একই IP থেকে ঘণ্টায় সর্বোচ্চ কয়টি checkout শুরু করা যাবে (পাবলিক endpoint অপব্যবহার ঠেকাতে)
export const CHECKOUT_LIMIT_PER_HOUR = 20;
