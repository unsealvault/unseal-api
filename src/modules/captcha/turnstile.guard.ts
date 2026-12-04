import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { TurnstileService } from "./turnstile.service";
import { getClientIp } from "../letter/client-ip";

export const TURNSTILE_HEADER = "x-turnstile-token";

// ব্যবহার: @UseGuards(TurnstileGuard) — ফ্রন্টএন্ড `x-turnstile-token` header-এ widget-এর token পাঠায়।
@Injectable()
export class TurnstileGuard implements CanActivate {
  constructor(protected readonly turnstile: TurnstileService) {}

  protected shouldSkip(_req: any): boolean {
    return false;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = GqlExecutionContext.create(context).getContext().req;
    if (this.shouldSkip(req)) return true;

    const header = req?.headers?.[TURNSTILE_HEADER];
    const token = Array.isArray(header) ? header[0] : header;
    await this.turnstile.verify(token, getClientIp(req));
    return true;
  }
}

// লগইন-করা ইউজারকে captcha লাগে না (তাদের email যাচাই করা + throttle আছে); শুধু গেস্টকে লাগে।
// ⚠️ OptionalGqlAuthGuard-এর *পরে* বসাতে হবে, যাতে req.user আগে সেট হয়:
//   @UseGuards(OptionalGqlAuthGuard, GuestTurnstileGuard)
@Injectable()
export class GuestTurnstileGuard extends TurnstileGuard {
  protected shouldSkip(req: any): boolean {
    return !!req?.user;
  }
}
