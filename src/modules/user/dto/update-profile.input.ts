import { InputType, Field } from "@nestjs/graphql";
import { Transform } from "class-transformer";
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { PROFILE_LIMITS } from "../user.schema";

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

// সব ফিল্ড ঐচ্ছিক: যেটা পাঠানো হবে শুধু সেটাই বদলাবে।
// penName / bio / backupEmail-এ ফাঁকা স্ট্রিং ("") পাঠালে সেই ফিল্ড মুছে যাবে।
// primary email এখান থেকে বদলানো যায় না (এটাই লগইন আইডি)।
@InputType()
export class UpdateProfileInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: "Display name cannot be empty" })
  @MaxLength(PROFILE_LIMITS.NAME_MAX, {
    message: `Display name must be at most ${PROFILE_LIMITS.NAME_MAX} characters`,
  })
  name?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(PROFILE_LIMITS.PEN_NAME_MAX, {
    message: `Pen name must be at most ${PROFILE_LIMITS.PEN_NAME_MAX} characters`,
  })
  penName?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(PROFILE_LIMITS.BIO_MAX, {
    message: `Bio must be at most ${PROFILE_LIMITS.BIO_MAX} characters`,
  })
  bio?: string;

  // "" মানে মুছে ফেলা, তাই শুধু non-empty স্ট্রিং হলেই ইমেইল ফরম্যাট যাচাই
  @Field(() => String, { nullable: true })
  @Transform(trim)
  @ValidateIf((o) => typeof o.backupEmail === "string" && o.backupEmail !== "")
  @IsEmail({}, { message: "Please provide a valid backup email address" })
  backupEmail?: string;
}
