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
import {
  LetterNotification,
  LetterNotificationSchema,
} from './letter-notification.schema';
import { LetterNotificationService } from './letter-notification.service';

@Module({
  imports: [
    PaymentModule,
    MailModule,
    MongooseModule.forFeature([
      { name: Letter.name, schema: LetterSchema },
      { name: User.name, schema: UserSchema },
      { name: LetterAuditLog.name, schema: LetterAuditLogSchema },
      { name: LetterNotification.name, schema: LetterNotificationSchema },
    ]),
  ],
  providers: [
    LetterService,
    LetterResolver,
    DeliveryTask,
    LetterAuditService,
    LetterNotificationService,
  ],
  exports: [LetterService],
})
export class LetterModule {}