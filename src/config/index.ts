import dotenv from "dotenv";
import path from "path";

// ✅ ডুপ্লিকেট ফিক্স (api): env পড়ার ৩টা আলাদা পদ্ধতি ছিল —
//   (ক) এই `config` অবজেক্ট, (খ) @nestjs/config-এর ConfigModule/ConfigService, (গ) সরাসরি process.env (১০+ জায়গায়)।
// এখন সব env এখান থেকেই পড়া হয়; ConfigModule/ConfigService আর ব্যবহার হয় না।
// নতুন env লাগলে শুধু এই ফাইলে যোগ করুন, তারপর কোডে `config.xxx` লিখুন।
//
// (ছোট বাগও ঠিক হয়েছে: আগে `path.join((process.cwd(), ".env"))` লেখা ছিল — বাড়তি বন্ধনীর কারণে
//  শুধু ".env" যেত; এখন সঠিকভাবে cwd + ".env")
dotenv.config({ path: path.join(process.cwd(), ".env") });

export default {
  NODE_ENV: process.env.NODE_ENV,
  port: process.env.PORT,
  db_url: process.env.DB_URL,

  jwt_access_secret: process.env.JWT_ACCESS_SECRET,
  // ✅ refresh token আলাদা secret দিয়ে সাইন হয়। JWT_REFRESH_SECRET না থাকলে access secret-এ fallback করে
  // (তখনও token-এর `type` claim দিয়ে access/refresh আলাদা রাখা হয়)।
  jwt_refresh_secret:
    process.env.JWT_REFRESH_SECRET || process.env.JWT_ACCESS_SECRET,
  // ✅ API-র সামনে কয়টা reverse proxy আছে (nginx = 1; Cloudflare + nginx = 2)। req.ip এর ওপর নির্ভর করে,
  // তাই ভুল সংখ্যা দিলে ক্লায়েন্ট নিজের IP জাল করতে পারবে।
  // ⚠️ `|| 1` ভুল ছিল: TRUST_PROXY_HOPS=0 (লোকাল, সামনে proxy নেই) দিলেও 1 হয়ে যেত
  trust_proxy_hops:
    process.env.TRUST_PROXY_HOPS !== undefined && process.env.TRUST_PROXY_HOPS !== ''
      ? Number(process.env.TRUST_PROXY_HOPS)
      : 1,

  // ✅ Cloudflare Turnstile (captcha) — secret শুধু সার্ভারে। production-এ না থাকলে সব captcha-protected mutation বন্ধ (fail-closed)।
  turnstile_secret_key: process.env.TURNSTILE_SECRET_KEY,

  // ✅ Google login — OAuth Client ID (Google Cloud Console > Credentials > OAuth client ID, type "Web application")।
  // ID token-এর `aud` এর সাথে মিলিয়ে যাচাই হয়; না থাকলে loginWithGoogle বন্ধ থাকে (secret লাগে না)।
  google_client_id: process.env.GOOGLE_CLIENT_ID,

  // ✅ ঐচ্ছিক: auth cookie-র domain attribute (যেমন ".unsealme.com")। সেট হলে cookie সেট ও clear — দুই জায়গাতেই
  // একই মান যায় (না মিললে browser cookie মুছবে না)। না থাকলে host-only cookie।
  cookie_domain: process.env.COOKIE_DOMAIN || undefined,
  bcrypt_salt_rounds: process.env.BCRYPT_SALT_ROUNDS,

  // ✅ FRONTEND_URL-এর localhost fallback আগে auth.service আর mail.service-এ আলাদা আলাদা লেখা ছিল
  frontend_url: process.env.FRONTEND_URL || "http://localhost:3000",

  resend_api_key: process.env.RESEND_API_KEY,
  // ✅ "from" ঠিকানার জন্য আগে দুটো আলাদা env ছিল (RESEND_FROM_EMAIL ও MAIL_FROM) আর fallback স্ট্রিং ৪ জায়গায়।
  // এখন একটাই `mail_from`; পুরনো .env-এ MAIL_FROM থাকলেও কাজ করবে।
  mail_from:
    process.env.RESEND_FROM_EMAIL ||
    process.env.MAIL_FROM ||
    "Unseal <onboarding@resend.dev>",
  support_email: process.env.SUPPORT_EMAIL || "support@unsealme.com",

  // ✅ Paddle: আগে এগুলো ConfigService দিয়ে পড়া হতো (বাকি সব এই অবজেক্ট দিয়ে) — এখন একই জায়গায়
  paddle_env:
    process.env.PADDLE_ENV === "production"
      ? ("production" as const)
      : ("sandbox" as const),
  paddle_api_key: process.env.PADDLE_API_KEY,
  paddle_webhook_secret: process.env.PADDLE_WEBHOOK_SECRET,
  paddle_product_id: process.env.PADDLE_PRODUCT_ID,
};
