import { Args, Context, ID, Int, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Throttle } from "@nestjs/throttler";
import { UseGuards } from "@nestjs/common";
import { UserService } from "./user.service";
import { User } from "./user.schema";
import { GqlAuthGuard } from "../auth/auth.guard";
import { AdminGuard } from "../auth/admin.guard";
import { CurrentUser } from "./current-user.decorator";
import { UpdateProfileInput } from "./dto/update-profile.input";
import { UpdatePreferencesInput } from "./dto/update-preferences.input";
import { DeleteAccountInput } from "./dto/delete-account.input";
import { AuthMessageResponse } from "../auth/dto/auth.dto";
import { clearAuthCookies } from "../auth/auth-cookie";
import { LIMITS } from "../../common/throttle/throttle.config";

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

  // অ্যাকাউন্ট মোছা (লগইন + পাসওয়ার্ড লাগে)। সফল হলে cookie-ও মুছে দেওয়া হয়।
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.deleteAccount)
  @UseGuards(GqlAuthGuard)
  async deleteMyAccount(
    @CurrentUser() user: User,
    @Args("input") input: DeleteAccountInput,
    @Context() context: any,
  ): Promise<AuthMessageResponse> {
    await this.userService.deleteAccount(user._id.toString(), input);
    clearAuthCookies(context?.res);
    return {
      statusCode: 200,
      success: true,
      message: "Your account has been deleted.",
    };
  }

  // ---------- ADMIN ----------
  @Query(() => [User], { name: "adminUsers" })
  @UseGuards(GqlAuthGuard, AdminGuard)
  async adminUsers(
    @Args("search", { nullable: true }) search?: string,
    @Args("limit", { type: () => Int, nullable: true }) limit?: number,
  ): Promise<User[]> {
    return this.userService.listUsers(search, limit ?? undefined);
  }

  @Mutation(() => User)
  @UseGuards(GqlAuthGuard, AdminGuard)
  async suspendUser(
    @CurrentUser() admin: User,
    @Args("userId", { type: () => ID }) userId: string,
  ): Promise<User> {
    return this.userService.setSuspended(String(admin._id), userId, true);
  }

  @Mutation(() => User)
  @UseGuards(GqlAuthGuard, AdminGuard)
  async unsuspendUser(
    @CurrentUser() admin: User,
    @Args("userId", { type: () => ID }) userId: string,
  ): Promise<User> {
    return this.userService.setSuspended(String(admin._id), userId, false);
  }
}
