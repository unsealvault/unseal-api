import { Field, InputType, Int, ObjectType } from "@nestjs/graphql";
import { Transform } from "class-transformer";
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { Contact, ContactStatus, ContactTopic } from "../contact.schema";

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

@InputType()
export class SendContactInput {
  @Field()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Name is required" })
  @MaxLength(100)
  name!: string;

  @Field()
  @Transform(trim)
  @IsEmail({}, { message: "A valid email address is required" })
  @MaxLength(254)
  email!: string;

  @Field(() => ContactTopic, { defaultValue: ContactTopic.GENERAL })
  @IsEnum(ContactTopic)
  @IsOptional()
  topic?: ContactTopic;

  @Field({ nullable: true })
  @Transform(trim)
  @IsString()
  @IsOptional()
  @MaxLength(100)
  orderId?: string;

  @Field()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Message is required" })
  @MinLength(10, { message: "Message must be at least 10 characters" })
  @MaxLength(5000, { message: "Message must be under 5000 characters" })
  message!: string;

  // Honeypot: আসল ইউজার এটা কখনো পূরণ করবে না, বট করবে।
  @Field({ nullable: true })
  @IsString()
  @IsOptional()
  website?: string;
}

@ObjectType()
export class ContactResponse {
  @Field()
  success!: boolean;

  @Field()
  message!: string;

  @Field({ nullable: true })
  ticketId?: string;
}

@InputType()
export class ContactListInput {
  @Field(() => Int, { defaultValue: 1 })
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Field(() => Int, { defaultValue: 20 })
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;

  @Field(() => ContactStatus, { nullable: true })
  @IsEnum(ContactStatus)
  @IsOptional()
  status?: ContactStatus;
}

@ObjectType()
export class ContactListResponse {
  @Field(() => [Contact])
  items!: Contact[];

  @Field(() => Int)
  total!: number;

  @Field(() => Int)
  page!: number;

  @Field(() => Int)
  totalPages!: number;
}
