import { Injectable, Logger } from "@nestjs/common";
import { GraphQLError } from "graphql";
import config from "src/config";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// ফ্রন্টএন্ড এই code দেখে widget reset করে ইউজারকে আবার verify করতে বলে
function captchaError(message: string) {
  return new GraphQLError(message, { extensions: { code: "CAPTCHA_FAILED" } });
}

@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);

  /** token বৈধ না হলে CAPTCHA_FAILED error ছোঁড়ে। token এক-ব্যবহারযোগ্য (Cloudflare নিজেই দ্বিতীয়বার reject করে)। */
  async verify(token: string | undefined, remoteIp?: string): Promise<void> {
    const secret = config.turnstile_secret_key;

    if (!secret) {
      if (config.NODE_ENV === "production") {
        // secret ভুলে বাদ পড়লে captcha চুপচাপ বন্ধ হয়ে যাওয়ার চেয়ে endpoint বন্ধ থাকা ভালো
        this.logger.error("TURNSTILE_SECRET_KEY is not set — rejecting request");
        throw captchaError("Verification is temporarily unavailable. Please try again later.");
      }
      return; // dev/test: captcha বাদ
    }

    if (!token || token.length > 2048) {
      throw captchaError("Please complete the verification challenge.");
    }

    try {
      const body = new URLSearchParams({ secret, response: token });
      if (remoteIp) body.set("remoteip", remoteIp);

      const res = await fetch(SITEVERIFY_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(5000),
      });
      const result = (await res.json()) as { success?: boolean; "error-codes"?: string[] };

      if (!result.success) {
        this.logger.warn(`Turnstile rejected: ${(result["error-codes"] || []).join(",")}`);
        throw captchaError("Verification failed. Please try again.");
      }
    } catch (error) {
      if (error instanceof GraphQLError) throw error;
      // Cloudflare-এ পৌঁছানো না গেলে fail-closed
      this.logger.error(`Turnstile siteverify error: ${error instanceof Error ? error.message : error}`);
      throw captchaError("Verification is temporarily unavailable. Please try again.");
    }
  }
}
