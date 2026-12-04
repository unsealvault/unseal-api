import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";

export type LetterNotificationDocument = LetterNotification & Document;

export const NOTIFICATION_STATUSES = [
  "pending", // পাঠানোর অপেক্ষায় (nextAttemptAt পার হলে claim করা যাবে)
  "sending", // কোনো worker claim করেছে; lockedUntil পর্যন্ত লিজ
  "sent", // সফল
  "failed", // চূড়ান্ত ব্যর্থ (ভুল ঠিকানা বা max attempts শেষ) — dead-letter
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

// "আনসিল ইমেইল পাঠানো"-র outbox। চিঠির নিজের status (sealed → delivered) ইমেইলের ওপর নির্ভর করে না;
// ইমেইলের অবস্থা শুধু এখানে থাকে। GraphQL-এ এর কোনো ফিল্ড যায় না।
@Schema({ timestamps: true })
export class LetterNotification {
  // প্রতি চিঠির জন্য একটাই রো (unique) — release ধাপ কয়েকবার/কয়েক instance-এ চললেও duplicate হয় না
  @Prop({ type: Types.ObjectId, ref: "Letter", required: true, unique: true })
  letterId!: Types.ObjectId;

  // release-এর সময়ের snapshot, যাতে পাঠানোর সময় Letter লোড করতে না হয়
  @Prop({ type: String, required: true })
  recipientEmail!: string;

  @Prop({ type: Date, required: true })
  letterCreatedAt!: Date;

  @Prop({ type: String, enum: NOTIFICATION_STATUSES, default: "pending" })
  status!: NotificationStatus;

  // প্রতিবার claim-এ +1 হয় (crash করা চেষ্টাও গোনা হয়, তাই poison-pill চিরকাল ঘুরবে না)।
  // একই সাথে fencing token: দেরিতে ফেরা পুরনো worker নতুন claim-এর ফল ওভাররাইট করতে পারে না।
  @Prop({ type: Number, default: 0 })
  attempts!: number;

  @Prop({ type: Date, required: true })
  nextAttemptAt!: Date;

  @Prop({ type: Date })
  lockedUntil?: Date;

  @Prop({ type: String })
  lockedBy?: string;

  @Prop({ type: Date })
  lastAttemptAt?: Date;

  @Prop({ type: String })
  lastError?: string;

  @Prop({ type: Date })
  sentAt?: Date;

  // Resend idempotency key। ফলাফল অনিশ্চিত হলে (crash/timeout) একই key থাকে;
  // নিশ্চিত ব্যর্থতার পর নতুন key বসে।
  @Prop({ type: String, required: true })
  idempotencyKey!: string;
}

export const LetterNotificationSchema =
  SchemaFactory.createForClass(LetterNotification);

// claim query: pending + due
LetterNotificationSchema.index({ status: 1, nextAttemptAt: 1 });
// claim query: মেয়াদ-উত্তীর্ণ লিজ
LetterNotificationSchema.index({ status: 1, lockedUntil: 1 });
