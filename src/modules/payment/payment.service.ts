import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { HydratedDocument, Model } from 'mongoose';
import { ConfigService } from '@nestjs/config'; 
import { User } from '../user/user.schema';


@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<User>,
    private configService: ConfigService,
  ) {}

  // ১. Gumroad Webhook প্রসেস করার মেথড
  async processGumroadPing(payload: any) {
    const expectedSellerId = this.configService.get<string>('GUMROAD_SELLER_ID');

    if (payload.seller_id !== expectedSellerId) {
      this.logger.warn(`Invalid Seller ID: ${payload.seller_id}`);
      throw new UnauthorizedException('Invalid Seller ID');
    }

    const buyerEmail = payload.email?.toLowerCase().trim();
    let user: HydratedDocument<User> | null = null;

    // চেকআউট লিংক থেকে userId পাঠালে সেটি দিয়ে খোঁজা
    if (payload.url_params) {
      try {
        const params = JSON.parse(payload.url_params);
        if (params.userId) {
          user = await this.userModel.findById(params.userId);
        }
      } catch {}
    }

    // নাহলে ইমেইল দিয়ে খোঁজা
    if (!user && buyerEmail) {
      user = await this.userModel.findOne({ email: buyerEmail });
    }

    if (!user) {
      this.logger.warn(`User not found for email: ${buyerEmail}`);
      return { status: 'user_not_found' };
    }

    // রিফান্ড হলে প্রিমিয়াম বাতিল করা
    if (payload.refunded === 'true' || payload.disputed === 'true') {
      user.isPremium = false;
      user.planType = 'free';
      await user.save();
      return { status: 'revoked' };
    }

    // প্রিমিয়াম আপগ্রেড করা
    user.isPremium = true;
    user.planType = 'one_time';
    user.gumroadSaleId = payload.sale_id;
    user.premiumPurchasedAt = new Date();
    await user.save();

    this.logger.log(`User ${user.email} upgraded to Premium!`);
    return { status: 'success' };
  }

  // ২. GraphQL Resolver-এর জন্য স্ট্যাটাস চেক মেথড
  async getSubscriptionStatus(userId: string) {
    return this.userModel.findById(userId).select('isPremium planType premiumPurchasedAt');
  }
}