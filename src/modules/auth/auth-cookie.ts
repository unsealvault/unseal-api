// auth-cookie.ts
// accessToken / refreshToken cookie সেট ও clear — দুটোই এক জায়গার options দিয়ে।
// ⚠️ Browser শুধু তখনই cookie মোছে যখন name + path + domain (+ secure/sameSite) সেট করার সময়ের সাথে মেলে।
// তাই set আর clear কখনো আলাদা options লিখবেন না — সবসময় এই ফাইলের `baseCookieOptions()` ব্যবহার করুন।
import type { CookieOptions, Response } from "express";
import config from "src/config";

export const ACCESS_TOKEN_COOKIE = "accessToken";
export const REFRESH_TOKEN_COOKIE = "refreshToken";

// JWT-র মেয়াদের সাথে cookie-র maxAge মিলিয়ে রাখা হয়েছে
export const ACCESS_TOKEN_TTL = "15m" as const;
export const REFRESH_TOKEN_TTL = "7d" as const;
const ACCESS_TOKEN_MAX_AGE_MS = 15 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === "production", // লাইভ সার্ভারে (HTTPS) true হবে
    sameSite: "lax",
    path: "/",
    ...(config.cookie_domain && { domain: config.cookie_domain }),
  };
}

export function setAuthCookies(
  res: Response | undefined,
  accessToken: string,
  refreshToken: string,
) {
  if (!res?.cookie) return;

  res.cookie(ACCESS_TOKEN_COOKIE, accessToken, {
    ...baseCookieOptions(),
    maxAge: ACCESS_TOKEN_MAX_AGE_MS,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, {
    ...baseCookieOptions(),
    maxAge: REFRESH_TOKEN_MAX_AGE_MS,
  });
}

export function clearAuthCookies(res: Response | undefined) {
  if (!res?.clearCookie) return;

  // maxAge দেওয়া হয়নি — clearCookie নিজেই expires অতীতে সেট করে
  res.clearCookie(ACCESS_TOKEN_COOKIE, baseCookieOptions());
  res.clearCookie(REFRESH_TOKEN_COOKIE, baseCookieOptions());
}
