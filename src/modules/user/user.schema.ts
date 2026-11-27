import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";
import { ObjectType, Field, ID } from "@nestjs/graphql";
import { STATUS } from "./user.constant";

export enum USER_ROLE {
  USER = "USER",
  ADMIN = "ADMIN",
}

@ObjectType()
@Schema({ timestamps: true })
export class User extends Document {
  @Field(() => ID)
  declare _id: Types.ObjectId;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, trim: true })
  name?: string;

  @Field(() => String)
  @Prop({
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
  })
  email!: string;

  @Prop({ type: String, required: true })
  password!: string;

  @Field(() => String)
  @Prop({ type: String, default: USER_ROLE.USER, enum: USER_ROLE })
  role!: string;

  @Field(() => String, { nullable: true })
  @Prop({
    default:
      "https://cdn.pixabay.com/photo/2015/10/05/22/37/blank-profile-picture-973460_960_720.png",
  })
  profilePhoto?: string;

  @Field(() => String)
  @Prop({ default: STATUS.Active, enum: STATUS })
  status?: string;

  @Field(() => Boolean)
  @Prop({ default: false })
  isDeleted?: boolean;

  // ---------- Email verification ----------
  @Field(() => Boolean)
  @Prop({ type: Boolean, default: false })
  isEmailVerified!: boolean;

  // শুধু SHA-256 hash সেভ হয়; raw token কখনো DB-তে যায় না। GraphQL-এ expose করা হয় না।
  @Prop({ type: String, select: false, index: true, sparse: true })
  emailVerificationTokenHash?: string;

  @Prop({ type: Date })
  emailVerificationExpires?: Date;

  // resend cooldown ঠিক রাখতে
  @Prop({ type: Date })
  emailVerificationSentAt?: Date;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;

  @Field(() => Boolean, { defaultValue: false })
  @Prop({ default: false })
  hasActiveSeal?: boolean;

  @Field(() => String, { nullable: true })
  @Prop({ type: String })
  sealReferenceId?: string;

  @Field()
  @Prop({ default: false })
  isPremium?: boolean;

  @Field()
  @Prop({ enum: ['free', 'one_time', 'subscription'], default: 'free' })
  planType?: string;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, default: null })
  gumroadSaleId?: string | null;

  @Field(() => Date, { nullable: true })
  @Prop({ type: Date, default: null })
  premiumPurchasedAt?: Date | null;
}

export const UserSchema = SchemaFactory.createForClass(User);
