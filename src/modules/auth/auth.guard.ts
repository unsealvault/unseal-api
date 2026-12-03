// auth.guard.ts
import { ExecutionContext, Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { GqlExecutionContext } from "@nestjs/graphql";

@Injectable()
export class GqlAuthGuard extends AuthGuard("jwt") {
  getRequest(context: ExecutionContext) {
    const ctx = GqlExecutionContext.create(context);
    const req = ctx.getContext().req;

    return req;
  }
}


// লগইন ঐচ্ছিক: টোকেন থাকলে req.user বসে, না থাকলে (বা ভুল হলে) null — কোনো error ছোঁড়ে না।
// গেস্ট ইউজার চিঠি সিল ও পেমেন্ট করতে পারবে, লগইন থাকলে চিঠি/পেমেন্ট তার অ্যাকাউন্টে যুক্ত হবে।
@Injectable()
export class OptionalGqlAuthGuard extends GqlAuthGuard {
  handleRequest(_err: unknown, user: any) {
    return user || null;
  }
}
