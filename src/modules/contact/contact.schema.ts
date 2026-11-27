import { Field, ID, ObjectType, registerEnumType } from "@nestjs/graphql";
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";

export enum ContactTopic {
  GENERAL = "General Support",
  BILLING = "Billing & Refunds",
  PRIVACY = "Privacy & Data",
  ABUSE = "Abuse / Legal Report",
}

export enum ContactStatus {
  NEW = "new",
  IN_PROGRESS = "in_progress",
  RESOLVED = "resolved",
}

registerEnumType(ContactTopic, { name: "ContactTopic" });
registerEnumType(ContactStatus, { name: "ContactStatus" });

export type ContactDocument = Contact & Document;

@ObjectType()
@Schema({ timestamps: true })
export class Contact {
  @Field(() => ID)
  declare _id: Types.ObjectId;

  @Field(() => String)
  @Prop({ required: true, trim: true, maxlength: 100 })
  name!: string;

  @Field(() => String)
  @Prop({ required: true, trim: true, lowercase: true, maxlength: 254, index: true })
  email!: string;

  @Field(() => ContactTopic)
  @Prop({ type: String, enum: Object.values(ContactTopic), default: ContactTopic.GENERAL })
  topic!: ContactTopic;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, trim: true, maxlength: 100 })
  orderId?: string;

  @Field(() => String)
  @Prop({ required: true, trim: true, maxlength: 5000 })
  message!: string;

  @Field(() => ContactStatus)
  @Prop({ type: String, enum: Object.values(ContactStatus), default: ContactStatus.NEW, index: true })
  status!: ContactStatus;

  // লগইন করা ইউজার হলে তার ID (optional)
  @Field(() => ID, { nullable: true })
  @Prop({ type: Types.ObjectId, ref: "User", required: false })
  userId?: Types.ObjectId;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, index: true })
  ipAddress?: string;

  @Field(() => String, { nullable: true })
  @Prop({ type: String, maxlength: 300 })
  userAgent?: string;

  @Field(() => Boolean)
  @Prop({ type: Boolean, default: false })
  notified!: boolean; // support inbox-এ ইমেইল গেছে কিনা

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export const ContactSchema = SchemaFactory.createForClass(Contact);
ContactSchema.index({ createdAt: -1 });
