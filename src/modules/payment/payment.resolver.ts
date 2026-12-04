import { Resolver, Query, Mutation, Args, Context, Int } from '@nestjs/graphql';
import { ForbiddenException, UseGuards } from '@nestjs/common';
import { PaymentService } from './payment.service';
import { GqlAuthGuard, OptionalGqlAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../user/current-user.decorator';
import { getClientIp } from '../letter/client-ip';
import { Throttle } from '@nestjs/throttler';
import { LIMITS } from '../../common/throttle/throttle.config';
import {
  CheckoutResponse,
  CreatePaymentCheckoutInput,
  PaymentHistoryItem,
  PaymentStatusResponse,
  PaymentTransactionView,
} from './payment.schema';

@Resolver()
export class PaymentResolver {
  constructor(private readonly paymentService: PaymentService) {}

  // লগইন ছাড়াও চলে (গেস্ট পেমেন্ট)। লগইন থাকলে userId আসে JWT থেকে —
  // ক্লায়েন্টের পাঠানো userId কখনো বিশ্বাস করা হয় না।
  @Mutation(() => CheckoutResponse, { name: 'createPaymentCheckout' })
  @Throttle(LIMITS.checkout)
  @UseGuards(OptionalGqlAuthGuard)
  async createPaymentCheckout(
    @Args('input') input: CreatePaymentCheckoutInput,
    @Context() context: any,
    @CurrentUser() user: { _id?: unknown } | null,
  ): Promise<CheckoutResponse> {
    return this.paymentService.createCheckout(
      input.years,
      user?._id ? String(user._id) : undefined,
      getClientIp(context.req),
    );
  }

  // লগইন করা ইউজারের নিজের পেমেন্ট হিস্টোরি। userId আসে JWT থেকে, তাই অন্যের পেমেন্ট দেখা যায় না।
  @Query(() => [PaymentHistoryItem], { name: 'myPayments' })
  @UseGuards(GqlAuthGuard)
  async myPayments(
    @CurrentUser() user: { _id: string },
  ): Promise<PaymentHistoryItem[]> {
    return this.paymentService.getMyPayments(String(user._id));
  }

  // ADMIN: সব পেমেন্টের তালিকা। শুধু role === "ADMIN" দেখতে পারবে।
  @Query(() => [PaymentTransactionView], { name: 'paymentTransactions' })
  @UseGuards(GqlAuthGuard)
  async paymentTransactions(
    @CurrentUser() user: { role?: string },
    @Args('status', { nullable: true }) status?: string,
    @Args('limit', { type: () => Int, nullable: true }) limit?: number,
  ): Promise<PaymentTransactionView[]> {
    if (!user || user.role !== 'ADMIN') {
      throw new ForbiddenException('Admin access required');
    }
    return this.paymentService.listTransactions(status, limit ?? undefined);
  }

  // paymentToken গোপন ও অনুমান-অযোগ্য (256-bit), তাই লগইন ছাড়াও নিরাপদ
  @Query(() => PaymentStatusResponse, { name: 'paymentStatus' })
  async paymentStatus(
    @Args('paymentToken') paymentToken: string,
  ): Promise<PaymentStatusResponse> {
    return this.paymentService.getPaymentStatus(paymentToken);
  }
}
