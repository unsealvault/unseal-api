import { InputType, Field } from "@nestjs/graphql";
import { IsBoolean, IsOptional } from "class-validator";

// যেটা পাঠানো হবে শুধু সেটাই বদলাবে
@InputType()
export class UpdatePreferencesInput {
  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  defaultPublicAnonymous?: boolean;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  reminderOneMonth?: boolean;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  reminderOneWeek?: boolean;
}
