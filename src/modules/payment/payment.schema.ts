import {
  Field,
  Float,
  ID,
  InputType,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsInt, Max, Min } from 'class-validator';
import { Document, Types } from 'mongoose';
import { MAX_PAID_YEARS, MIN_PAID_YEARS } from './payment.constants';

export enum PaymentStatus {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
  CHARGEBACK = 'CHARGEBACK',
}

registerEnumType(PaymentStatus, { name: 'PaymentStatus' });

@InputType()
export class CreatePaymentCheckoutInput {
  // চিঠি কত বছর পরে ডেলিভারি হবে (৩–১০); দাম এই সংখ্যা থেকে সার্ভারে হিসাব হয়
  @Field(() => Int)
  @IsInt()
  @Min(MIN_PAID_YEARS)
  @Max(MAX_PAID_YEARS)
  years!: number;
}

@ObjectType()
export class CheckoutResponse {
  // Paddle.js overlay এই id দিয়ে checkout খোলে
  @Field()
  transactionId!: string;

  // এই পেমেন্টকে চিঠির সাথে জোড়ার গোপন টোকেন। শুধু এখানেই একবার দেওয়া হয়
  @Field()
  paymentToken!: string;

  // fallback: Paddle-hosted/default payment link URL
  @Field(() => String, { nullable: true })
  checkout_url?: string | null;
}

@ObjectType()
export class PaymentStatusResponse {
  // pending | completed | refunded | chargeback
  @Field()
  status!: string;

  @Field(() => Int)
  years!: number;

  // এই পেমেন্টে ইতিমধ্যে একটি চিঠি সিল হয়ে গেছে কি না
  @Field()
  consumed!: boolean;
}

// ইউজারের ড্যাশবোর্ডে পেমেন্ট হিস্টোরির একটি সারি। tokenHash/ipAddress কখনো ফেরত যায় না।
@ObjectType()
export class PaymentHistoryItem {
  @Field(() => ID)
  _id!: string;

  // Paddle transaction id (txn_...)
  @Field(() => String, { nullable: true })
  transactionId?: string | null;

  // Paddle invoice number (যেমন 325-10397); webhook-এ পেমেন্ট confirm হওয়ার সময় সেভ হয়
  @Field(() => String, { nullable: true })
  invoiceNumber?: string | null;

  // ইউজারকে দেখানোর লেবেল: "Visa •••• 4242", "PayPal", "Apple Pay"
  @Field(() => String, { nullable: true })
  paymentMethod?: string | null;

  // completed | refunded | chargeback
  @Field()
  status!: string;

  // কত বছর পর্যন্ত ডেলিভারির চিঠির জন্য পেমেন্ট
  @Field(() => Int)
  years!: number;

  // সেন্টে (499 = $4.99); Paddle যে মোট অঙ্ক নিয়েছে (ট্যাক্স সহ)
  @Field(() => Int, { nullable: true })
  amountCents?: number | null;

  @Field(() => String, { nullable: true })
  currency?: string | null;

  // এই পেমেন্টে কোনো চিঠি সিল হয়েছে কি না
  @Field()
  consumed!: boolean;

  @Field(() => ID, { nullable: true })
  letterId?: string | null;

  // সংশ্লিষ্ট চিঠির তথ্য (চিঠি থাকলে)
  @Field(() => String, { nullable: true })
  recipientEmail?: string | null;

  @Field(() => Date, { nullable: true })
  deliverAt?: Date | null;

  @Field(() => Date, { nullable: true })
  paidAt?: Date | null;

  // লগইন ছাড়া (গেস্ট হিসেবে) করা পেমেন্ট, যা ইমেইল মিলে অ্যাকাউন্টে দেখানো হচ্ছে
  @Field()
  paidAsGuest!: boolean;

  @Field(() => Date, { nullable: true })
  refundedAt?: Date | null;
}

@ObjectType()
@Schema({ collection: 'payment_transactions', timestamps: true })
export class PaymentTransaction {
  @Field(() => ID)
  _id!: Types.ObjectId;

  @Field(() => ID, { nullable: true })
  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  userId?: Types.ObjectId | null;

  @Field(() => ID, { nullable: true })
  @Prop({ type: Types.ObjectId, ref: 'Letter', default: null, index: true })
  letterId?: Types.ObjectId | null;

  @Field({ nullable: true })
  @Prop({ index: true })
  transactionId?: string;

  @Field({ nullable: true })
  @Prop({ index: true })
  paddleCustomerId?: string;

  // ক্রেতার ইমেইল (Paddle customer থেকে, normalize করা)। গেস্ট পেমেন্ট পরে অ্যাকাউন্টের সাথে মেলাতে লাগে।
  // @Field নেই — GraphQL-এ সরাসরি expose হয় না (admin view আলাদা type)।
  @Prop({ type: String, lowercase: true, trim: true, index: true })
  payerEmail?: string;

  // Paddle invoice number (transaction.completed webhook থেকে)
  @Prop({ type: String })
  invoiceNumber?: string;

  // card | paypal | apple_pay | google_pay ...
  @Prop({ type: String })
  paymentMethodType?: string;

  // visa | mastercard | american_express ... (শুধু card হলে)
  @Prop({ type: String })
  cardBrand?: string;

  @Prop({ type: String })
  cardLast4?: string;

  @Field(() => Int)
  @Prop({ required: true })
  years!: number;

  // DB-তে স্ট্রিং হিসেবে যেমন "499" থাকতে পারে
  @Field(() => String, { nullable: true })
  @Prop({ type: String, default: null })
  amount?: string | null;

  @Field()
  @Prop({ required: true, default: 'USD' })
  currency!: string;

  @Field()
  @Prop({ type: String, default: 'pending', index: true })
  status!: string;

  @Field()
  @Prop({ type: Boolean, default: false })
  consumed!: boolean;

  @Field(() => Date, { nullable: true })
  @Prop({ type: Date, default: null })
  consumedAt?: Date | null;

  @Field(() => Date, { nullable: true })
  @Prop({ type: Date, default: null })
  completedAt?: Date | null;

  @Field(() => Date, { nullable: true })
  @Prop({ type: Date, default: null })
  refundedAt?: Date | null;

  // সিকিউরিটির কারণে @Field() নেই যাতে GraphQL-এ expose না হয়
  @Prop({ type: String, select: false })
  tokenHash?: string;

  @Prop({ type: String })
  ipAddress?: string;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export type PaymentTransactionDocument = PaymentTransaction & Document;
export const PaymentTransactionSchema =
  SchemaFactory.createForClass(PaymentTransaction);

/// ADMIN: সব পেমেন্টের তালিকার একটি সারি। tokenHash/ipAddress কখনো ফেরত যায় না।
@ObjectType()
export class PaymentTransactionView {
  @Field(() => ID)
  _id!: string;

  @Field()
  transactionId!: string;

  // pending | completed | refunded | chargeback
  @Field()
  status!: string;

  @Field(() => Int)
  years!: number;

  // সেন্টে, স্ট্রিং হিসেবে (যেমন "499")
  @Field(() => String, { nullable: true })
  amount?: string | null;

  // ডলারে (499 -> 4.99)
  @Field(() => Number, { nullable: true })
  amountUsd?: number | null;

  @Field(() => String, { nullable: true })
  currency?: string | null;

  @Field()
  consumed!: boolean;

  @Field(() => ID, { nullable: true })
  userId?: string | null;

  @Field(() => ID, { nullable: true })
  letterId?: string | null;

  // checkout-এ ক্রেতার দেওয়া ইমেইল
  @Field(() => String, { nullable: true })
  payerEmail?: string | null;

  @Field(() => Date, { nullable: true })
  completedAt?: Date | null;

  @Field(() => Date, { nullable: true })
  refundedAt?: Date | null;

  @Field(() => Date)
  createdAt!: Date;
}