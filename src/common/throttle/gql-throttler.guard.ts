import { ExecutionContext, Injectable } from "@nestjs/common";
import { GqlContextType, GqlExecutionContext } from "@nestjs/graphql";
import { ThrottlerGuard, ThrottlerException } from "@nestjs/throttler";
import { getClientIp } from "../../modules/letter/client-ip";

// @nestjs/throttler ডিফল্টভাবে HTTP-র জন্য; GraphQL-এ req/res আসে GraphQL context থেকে।
// REST route (যেমন Paddle webhook) এখানে এলেও ভাঙে না।
@Injectable()
export class GqlThrottlerGuard extends ThrottlerGuard {
  getRequestResponse(context: ExecutionContext) {
    if (context.getType<GqlContextType>() === "graphql") {
      const ctx = GqlExecutionContext.create(context).getContext();
      return { req: ctx.req, res: ctx.res };
    }
    const http = context.switchToHttp();
    return { req: http.getRequest(), res: http.getResponse() };
  }

  // tracker = যাচাই-করা client IP (জাল-করা X-Forwarded-For নয়)
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return getClientIp(req);
  }

  protected async throwThrottlingException(): Promise<void> {
    throw new ThrottlerException(
      "Too many requests. Please wait a few minutes and try again.",
    );
  }
}
