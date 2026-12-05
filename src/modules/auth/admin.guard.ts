import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";

// ব্যবহার: @UseGuards(GqlAuthGuard, AdminGuard) — আগে লগইন যাচাই, তারপর role।
// JwtStrategy.validate এখন role DB থেকে আনে, তাই কারও ADMIN অধিকার সরালে সাথে সাথে কার্যকর হয়।
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = GqlExecutionContext.create(context).getContext().req;
    if (req?.user?.role !== "ADMIN") {
      throw new ForbiddenException("Admin access required");
    }
    return true;
  }
}
