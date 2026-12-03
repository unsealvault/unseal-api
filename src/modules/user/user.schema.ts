import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";
import { ObjectType, Field, ID } from "@nestjs/graphql";
import { STATUS } from "./user.constant";

export enum USER_ROLE {
  USER = "USER",
  ADMIN = "ADMIN",
}

// ইউজারের সেটিংস। পুরনো ইউজারদের ডকুমেন্টে এই ফিল্ড না থাকলে Mongoose নিজেই default বসিয়ে দেয়।
@ObjectType()
@Schema({ _id: false })
export class UserPreferences {
  // পাবলিক চিঠিতে pen name-এর বদলে "Anonymous" দেখানো হবে কি না
  @Field(() => Boolean)
  @Prop({ type: Boolean, default: true })
  defaultPublicAnonymous!: boolean;

  // ডেলিভারির ৩০ দিন আগে রিমাইন্ডার ইমেইল
  @Field(() => Boolean)
  @Prop({ type: Boolean, default: true })
  reminderOneMonth!: boolean;

  // ডেলিভারির ৭ দিন আগে রিমাইন্ডার ইমেইল
  @Field(() => Boolean)
  @Prop({ type: Boolean, default: true })
  reminderOneWeek!: boolean;
}

export const UserPreferencesSchema =
  SchemaFactory.createForClass(UserPreferences);

export const PROFILE_LIMITS = {
  NAME_MAX: 60,
  PEN_NAME_MAX: 40,
  BIO_MAX: 280,
} as const;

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
  @Prop({ type: String })
  profilePhoto?: string;

  // ---------- Profile ----------
  // পাবলিক আর্কাইভে চিঠি শেয়ার করলে এই নামে দেখানো হয়
  @Field(() => String, { nullable: true })
  @Prop({ type: String, trim: true, maxlength: PROFILE_LIMITS.PEN_NAME_MAX })
  penName?: string;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, trim: true, maxlength: PROFILE_LIMITS.BIO_MAX })
  bio?: string;

  // দীর্ঘমেয়াদি চিঠির জন্য বিকল্প যোগাযোগের ইমেইল (লগইন ইমেইল নয়)
  @Field(() => String, { nullable: true })
  @Prop({ type: String, trim: true, lowercase: true })
  backupEmail?: string;

  @Field(() => UserPreferences)
  @Prop({ type: UserPreferencesSchema, default: () => ({}) })
  preferences!: UserPreferences;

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
}

export const UserSchema = SchemaFactory.createForClass(User);
