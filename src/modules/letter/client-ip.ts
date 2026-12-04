// ⚠️ আগে এখানে `X-Forwarded-For`-এর প্রথম মান সরাসরি পড়া হতো — ওটা ক্লায়েন্ট নিজে বসিয়ে দিতে পারে,
// ফলে প্রতি request-এ নতুন "IP" দিয়ে সব IP-ভিত্তিক limit পার হওয়া যেত।
// এখন শুধু `req.ip`: main.ts-এর `trust proxy` (TRUST_PROXY_HOPS) অনুযায়ী Express শুধু নিজের proxy-র
// যোগ করা মান ধরে, ক্লায়েন্টের বসানো অংশ ধরে না।
export function getClientIp(req: any): string {
  return req?.ip || req?.socket?.remoteAddress || "127.0.0.1";
}
