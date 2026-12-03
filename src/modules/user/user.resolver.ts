import { Args, Mutation, Resolver } from "@nestjs/graphql";
import { UseGuards } from "@nestjs/common";
import { UserService } from "./user.service";
import { User } from "./user.schema";
import { GqlAuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "./current-user.decorator";
import { UpdateProfileInput } from "./dto/update-profile.input";
import { UpdatePreferencesInput } from "./dto/update-preferences.input";

@Resolver(() => User)
export class UserResolver {
  constructor(private readonly userService: UserService) { }

  // userId সবসময় JWT থেকে আসে — ক্লায়েন্ট থেকে কোনো userId নেওয়া হয় না,
  // তাই কেউ অন্যের প্রোফাইল বদলাতে পারবে না।
  @Mutation(() => User)
  @UseGuards(GqlAuthGuard)
  async updateMyProfile(
    @CurrentUser() user: User,
    @Args("input") input: UpdateProfileInput,
  ): Promise<User> {
    return this.userService.updateProfile(user._id.toString(), input);
  }

  @Mutation(() => User)
  @UseGuards(GqlAuthGuard)
  async updateMyPreferences(
    @CurrentUser() user: User,
    @Args("input") input: UpdatePreferencesInput,
  ): Promise<User> {
    return this.userService.updatePreferences(user._id.toString(), input);
  }
}