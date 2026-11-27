import { promises as dns } from "dns";

// প্যাকেজটা একটা JSON array (ডোমেইনের তালিকা) এক্সপোর্ট করে।
// require ব্যবহার করেছি, যাতে tsconfig-এ resolveJsonModule না লাগে।
// eslint-disable-next-line @typescript-eslint/no-var-requires
const disposableList: string[] = require("disposable-email-domains");

const DISPOSABLE_DOMAINS = new Set(disposableList);

export const isDisposableEmail = (domain: string): boolean => {
  const parts = domain.toLowerCase().split(".");

  // sub.mailinator.com হলেও যেন ধরা পড়ে: mailinator.com পর্যন্ত প্রতিটা অংশ চেক করা হয়
  for (let i = 0; i < parts.length - 1; i++) {
    if (DISPOSABLE_DOMAINS.has(parts.slice(i).join("."))) return true;
  }
  return false;
};

/** ডোমেইনে মেইল নেওয়ার সার্ভার (MX) আছে কিনা */
export const hasMailServer = async (domain: string): Promise<boolean> => {
  try {
    const records = await dns.resolveMx(domain);
    return records.length > 0;
  } catch (err: any) {
    if (err?.code === "ENOTFOUND" || err?.code === "ENODATA") return false;
    return true; // DNS-এ সাময়িক সমস্যা হলে আসল ইউজারকে আটকাবো না
  }
};