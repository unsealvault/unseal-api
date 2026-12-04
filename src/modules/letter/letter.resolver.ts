// src/letter/letter.resolver.ts
import { Resolver, Query, Mutation, Args, Context } from "@nestjs/graphql";
import { LetterService } from "./letter.service";
import { CreateLetterInput, LetterType } from "./dto/letter.input";
import { Letter } from "./letter.schema";
import { LetterStats } from "./dto/letter-stats.type";
import { UseGuards } from "@nestjs/common";
import { GqlAuthGuard, OptionalGqlAuthGuard } from "../auth/auth.guard";
import { User } from "../user/user.schema";
import { getClientIp } from "./client-ip";
import { CurrentUser } from "../user/current-user.decorator";
import { Throttle } from "@nestjs/throttler";
import { LIMITS } from "../../common/throttle/throttle.config";
import { GuestTurnstileGuard } from "../captcha/turnstile.guard";

@Resolver(() => LetterType)
export class LetterResolver {
  constructor(private readonly letterService: LetterService) {}

  @Query(() => [Letter], { name: "myLetters" })
  @UseGuards(GqlAuthGuard)
  async getMyLetters(
    @CurrentUser() user: User,
    @Context() context: any,
  ): Promise<Letter[]> {
    return this.letterService.getMyLetters(
      user._id.toString(),
      getClientIp(context.req),
    );
  }

  // প্রোফাইল পেজের সংখ্যা (শুধু count; myLetters-এর মতো সব চিঠি ডিক্রিপ্ট করে না)
  @Query(() => LetterStats, { name: "myLetterStats" })
  @UseGuards(GqlAuthGuard)
  async getMyLetterStats(@CurrentUser() user: User): Promise<LetterStats> {
    return this.letterService.getMyLetterStats(user._id.toString());
  }

  // লগইন ঐচ্ছিক: গেস্টও চিঠি সিল করতে পারে। লগইন থাকলে JWT থেকে userId বসে
  // (আগে guard না থাকায় req.user কখনো সেট হতো না)।
  // ⚠️ গেস্ট হলে captcha বাধ্যতামূলক (লগইন থাকলে লাগে না) — নইলে যে কেউ আমাদের ডোমেইন থেকে
  // যেকোনো ঠিকানায় ইমেইল পাঠাতে পারত। guard-এর ক্রম গুরুত্বপূর্ণ: আগে auth, তারপর captcha।
  @Mutation(() => Letter)
  @Throttle(LIMITS.sealLetter)
  @UseGuards(OptionalGqlAuthGuard, GuestTurnstileGuard)
  sealLetter(
    @Args("input") input: CreateLetterInput,
    @Context() context: any,
    @CurrentUser() user: { _id?: unknown } | null,
  ): Promise<Letter> {
    // Get client IP address from request headers or socket
    const clientIp = getClientIp(context.req);

    const authUserId = user?._id ? String(user._id) : undefined;

    return this.letterService.sealLetter(input, clientIp, authUserId);
  }

 // Unsell Letter for Public Vault
  @Query(() => [LetterType])
  async publicLetters(): Promise<LetterType[]> {
    return this.letterService.getPublicLetters();
  }

  // Unseal my Letter by id: লগইন লাগবে; শুধু owner বা recipient (ইমেইল মিললে) পড়তে পারে
  @Query(() => LetterType, { nullable: true })
  @UseGuards(GqlAuthGuard)
  async getMyLetterById(
    @Args("_id") _id: string,
    @CurrentUser() user: User,
    @Context() context: any,
  ): Promise<LetterType> {
    return this.letterService.findById(
      _id,
      user._id.toString(),
      getClientIp(context.req),
    );
  }

 
}