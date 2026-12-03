import { Field, ID, ObjectType } from "@nestjs/graphql";
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";

export type LetterDocument = Letter & Document;

@ObjectType()
@Schema({ timestamps: true })
export class Letter {
  @Field(() => ID)
  declare _id: Types.ObjectId;

  @Field(() => ID, { nullable: true })
  @Prop({ type: Types.ObjectId, ref: 'User', required: false, index: true })
  userId?: Types.ObjectId;

  @Field(() => String)
  @Prop({ required: true, trim: true, lowercase: true })
  recipientEmail!: string;

  // নতুন চিঠি (encryptionMode = "server"): base64(iv|tag|ciphertext), AES-256-GCM, প্রতি চিঠির নিজস্ব DEK দিয়ে।
  // পুরনো চিঠি (encryptionMode = "client"): ব্রাউজারে PBKDF2 + AES-GCM দিয়ে এনক্রিপ্ট করা, ক্লায়েন্টই ডিক্রিপ্ট করে।
  // server-mode চিঠির ciphertext কখনো ক্লায়েন্টকে পাঠানো হয় না (null যায়)।
  @Field(() => String, { nullable: true })
  @Prop({ type: String, required: true })
  encryptedContent?: string | null;

  // DEK, master key দিয়ে wrap করা। শুধু server-mode চিঠিতে থাকে; default query-তে লোড হয় না, GraphQL-এ যায় না।
  @Prop({ type: String, required: false, select: false })
  wrappedDek?: string;

  // কোন ধরনের key provider (এখন শুধু "local"; ভবিষ্যতে "gcp-kms" ইত্যাদি)
  @Prop({ type: String, required: false, index: true, sparse: true })
  keyProvider?: string;

  // master key-র version ("v1", "v2"...), rotation-এর জন্য
  @Prop({ type: String, required: false })
  keyVersion?: string;

  // ডিক্রিপ্ট করা লেখা: DB-তে সেভ হয় না। শুধু অনুমোদিত পাঠকের জন্য, ডেলিভারি তারিখ পার হওয়ার পর।
  @Field(() => String, { nullable: true })
  content?: string | null;

  // "server" = সার্ভারে envelope encryption, "client" = পুরনো ব্রাউজার-সাইড এনক্রিপশন
  @Field(() => String)
  encryptionMode!: string;

  @Field(() => Date)
  @Prop({ required: true })
  deliverAt!: Date;

  @Field(() => String, { defaultValue: "self" })
  @Prop({ default: "self", enum: ["self", "someone_else"] })
  audience!: string;

  @Field(() => String, { defaultValue: "private" })
  @Prop({ default: "private", enum: ["private", "public"] })
  visibility!: string;

  @Field(() => String, { nullable: true, defaultValue: "Anonymous" })
  @Prop({ default: "Anonymous", trim: true })
  authorName?: string;

  @Field(() => String, { defaultValue: "sealed" })
  @Prop({
    type: String,
    enum: ["sealed", "delivered"],
    default: "sealed",
  })
  status!: string;

  @Field(() => [String], { defaultValue: [] })
  @Prop({ type: [String], default: [] })
  images: string[] = [];

  @Field(() => [String], { defaultValue: [] })
  @Prop({ type: [String], default: [] })
  audio: string[] = [];

  @Field(() => [String], { defaultValue: [] })
  @Prop({ type: [String], default: [] })
  videos: string[] = [];

  @Field(() => [String], { defaultValue: [] })
  @Prop({ type: [String], default: [] })
  files: string[] = [];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  @Prop({ type: Date, required: false })
  updatedAt?: Date;

  @Field(() => String, { nullable: true }) 
  @Prop({ type: String, required: false, trim: true })
  paymentId?: string;

  @Field(() => String, { nullable: true })
  ipAddress?: string;
}

export const LetterSchema = SchemaFactory.createForClass(Letter);