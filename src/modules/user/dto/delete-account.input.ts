import { Field, InputType } from "@nestjs/graphql";
import { IsNotEmpty, IsString, MaxLength } from "class-validator";

@InputType()
export class DeleteAccountInput {
  // অ্যাকাউন্ট মোছার আগে পাসওয়ার্ড দিয়ে নিশ্চিত করতে হয় (চুরি যাওয়া session দিয়ে যেন মোছা না যায়)
  @Field(() => String)
  @IsString()
  @IsNotEmpty({ message: "Password is required" })
  @MaxLength(72)
  password!: string;
}
