// resolver-এর আগের লজিকই, শুধু এক জায়গায় আনা হয়েছে
export function getClientIp(req: any): string {
  return (
    (req?.headers?.["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req?.ip ||
    req?.socket?.remoteAddress ||
    "127.0.0.1"
  );
}
