import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PaymentService } from './payment.service';
import { PaymentResolver } from './payment.resolver';
import { PaymentWebhookController } from './payment-webhook.controller';
import { User, UserSchema } from '../user/user.schema';
import {
  PaymentTransaction,
  PaymentTransactionSchema,
} from './payment.schema';
import { Letter, LetterSchema } from '../letter/letter.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: PaymentTransaction.name, schema: PaymentTransactionSchema },
      { name: Letter.name, schema: LetterSchema },
    ]),
  ],
  controllers: [PaymentWebhookController],
  providers: [PaymentResolver, PaymentService],
  exports: [PaymentService],
})
export class PaymentModule {}
