import { Resolver, Query, Args } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { PaymentService } from './payment.service';
import { User } from '../user/user.schema';

// আপনার প্রজেক্টের AuthGuard ইম্পোর্ট করুন
// import { GqlAuthGuard } from '../auth/guards/gql-auth.guard';

@Resolver(() => User)
export class PaymentResolver {
  constructor(private readonly paymentService: PaymentService) {}

  @Query(() => User, { name: 'mySubscriptionStatus' })
  // @UseGuards(GqlAuthGuard)
  async getMySubscriptionStatus(@Args('userId') userId: string) {
    return this.paymentService.getSubscriptionStatus(userId);
  }
}