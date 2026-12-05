// সব rate limit এক জায়গায়। ttl মিলিসেকেন্ডে; limit = ওই সময়ে প্রতি IP-তে সর্বোচ্চ request।
// ব্যবহার: @Throttle(LIMITS.login)
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const DEFAULT_LIMIT = { limit: 120, ttl: MINUTE }; // সব operation-এর জন্য সাধারণ সীমা

export const LIMITS = {
  login: { default: { limit: 5, ttl: MINUTE } },
  signUp: { default: { limit: 5, ttl: HOUR } },
  resendVerification: { default: { limit: 3, ttl: 10 * MINUTE } },
  verifyEmail: { default: { limit: 10, ttl: 10 * MINUTE } },
  changePassword: { default: { limit: 5, ttl: 10 * MINUTE } },
  googleLogin: { default: { limit: 10, ttl: MINUTE } },
  forgotPassword: { default: { limit: 3, ttl: 10 * MINUTE } },
  resetPassword: { default: { limit: 5, ttl: 10 * MINUTE } },
  deleteAccount: { default: { limit: 5, ttl: 10 * MINUTE } },
  // frontend প্রতি page load-এ (guest হলেও) একবার refresh চেষ্টা করে — তাই একটু উদার
  refreshToken: { default: { limit: 30, ttl: MINUTE } },
  sealLetter: { default: { limit: 10, ttl: HOUR } },
  contact: { default: { limit: 5, ttl: HOUR } },
  checkout: { default: { limit: 10, ttl: HOUR } },
} as const;
