import { InputType, Field, ObjectType, ID } from "@nestjs/graphql";
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  IsDate,
  IsOptional,
  IsArray,
  IsIn,
  MaxLength,
} from "class-validator";
import { Type } from "class-transformer";
import { Types } from "mongoose";

@InputType()
export class CreateLetterInput {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  userId?: string;

  @Field()
  @IsEmail({}, { message: "A valid email address is required" })
  @IsNotEmpty()
  recipientEmail!: string;

  // চিঠির লেখা (plaintext, TLS-এর ওপর দিয়ে আসে)। সার্ভার নিজেই এনক্রিপ্ট করে সেভ করে।
  @Field()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000, { message: "Letter is too long (max 20,000 characters)" })
  content!: string;

  @Field()
  @Type(() => Date)
  @IsDate()
  deliverAt!: Date;

  @Field({ defaultValue: "self" })
  @IsString()
  @IsIn(["self", "someone_else"])
  @IsOptional()
  audience?: string;

  @Field({ defaultValue: "private" })
  @IsString()
  @IsIn(["private", "public"])
  @IsOptional()
  visibility?: string;

  @Field({ nullable: true })
  @IsString()
  @IsOptional()
  authorName?: string;
 
  @Field(() => [String], { defaultValue: [] })
  @IsArray()
  @IsOptional()
  images?: string[];

  @Field(() => [String], { defaultValue: [] })
  @IsArray()
  @IsOptional()
  audio?: string[];

  @Field(() => [String], { defaultValue: [] })
  @IsArray()
  @IsOptional()
  videos?: string[];

  @Field(() => [String], { defaultValue: [] })
  @IsArray()
  @IsOptional()
  files?: string[];

  // ২ বছরের বেশি দূরের চিঠির জন্য পেমেন্টের গোপন টোকেন (createPaymentCheckout থেকে পাওয়া)।
  // ২ বছরের মধ্যের (ফ্রি) চিঠিতে লাগে না।
  @Field(() => String, { nullable: true })
  @IsString()
  @IsOptional()
  @MaxLength(128)
  paymentToken?: string;
}

@ObjectType()
export class LetterType {
  @Field(() => ID)
  declare _id: Types.ObjectId;

  @Field(() => ID, { nullable: true })
  userId?: string;

  @Field()
  recipientEmail!: string;

  // শুধু পুরনো (client-mode) চিঠির জন্য; server-mode চিঠিতে null
  @Field(() => String, { nullable: true })
  encryptedContent?: string | null;

  // ডিক্রিপ্ট করা লেখা, শুধু অনুমোদিত পাঠক + ডেলিভারি তারিখের পর
  @Field(() => String, { nullable: true })
  content?: string | null;

  @Field(() => String)
  encryptionMode!: string;

  @Field()
  status!: string;

  @Field()
  deliverAt!: Date;

  @Field(() => String, { defaultValue: 'self' })
  audience!: string;

  @Field(() => String, { defaultValue: 'private' })
  visibility!: string;

  @Field(() => String, { nullable: true, defaultValue: 'Anonymous' })
  authorName?: string;

  @Field(() => [String], { defaultValue: [] })
  images!: string[];

  @Field(() => [String], { defaultValue: [] })
  audio!: string[];

  @Field(() => [String], { defaultValue: [] })
  videos!: string[];

  @Field(() => [String], { defaultValue: [] })
  files!: string[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => String, { nullable: true })
  paymentId?: string;




  
}