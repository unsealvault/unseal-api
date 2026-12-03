import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose'; 
import { LetterService } from './letter.service';
import { LetterResolver } from './letter.resolver';
import { Letter, LetterSchema } from './letter.schema';
import { User, UserSchema } from '../user/user.schema';
import { DeliveryTask } from '../tasks/delivery.task';
import { MailModule } from '../mail/mail.module';
import { LetterAuditLog, LetterAuditLogSchema } from './letter-audit.schema';
import { LetterAuditService } from './letter-audit.service';
import { PaymentModule } from '../payment/payment.module';

@Module({
  imports: [
    PaymentModule,
    MailModule, // ✅ ডুপ্লিকেট ফিক্স: MailService এখন আলাদা provider নয়, MailModule থেকে আসে
    MongooseModule.forFeature([
      { name: Letter.name, schema: LetterSchema },
      { name: User.name, schema: UserSchema },
      { name: LetterAuditLog.name, schema: LetterAuditLogSchema },
    ]),
  ],
  providers: [LetterService, LetterResolver, DeliveryTask, LetterAuditService],
  exports: [LetterService],
})
export class LetterModule {}