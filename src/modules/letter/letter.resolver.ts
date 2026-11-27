// src/letter/letter.resolver.ts
import { Resolver, Query, Mutation, Args, Context } from "@nestjs/graphql";
import { LetterService } from "./letter.service";
import { CreateLetterInput, LetterType } from "./dto/letter.input";
import { Letter } from "./letter.schema";
import { UseGuards } from "@nestjs/common";
import { GqlAuthGuard } from "../auth/auth.guard"; 
import { CurrentUser } from "../auth/currentUser.decorator";
import { User } from "../user/user.schema";

@Resolver(() => LetterType)
export class LetterResolver {
  constructor(private readonly letterService: LetterService) {}

  @Query(() => [Letter], { name: "myLetters" })
  @UseGuards(GqlAuthGuard)
  async getMyLetters(@CurrentUser() user: User): Promise<Letter[]> {
    return this.letterService.getMyLetters(
      user._id.toString(),
      (user as any).email,
    );
  }

  // Create / Seal Letter
  // @Mutation(() => Letter)
  //   sealLetter(@Args('input') input: CreateLetterInput): Promise<Letter> {
  //     return this.letterService.sealLetter(input);
  //   }

  @Mutation(() => Letter) 
  @UseGuards(GqlAuthGuard)    
  sealLetter(
    @Args("input") input: CreateLetterInput,
    @Context() context: any,
    @CurrentUser() user: { _id?: unknown } | null,
  ): Promise<Letter> {
    const req = context.req;

   // Get client IP address from request headers or socket
    const clientIp =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      "127.0.0.1";

    const authUserId = user?._id ? String(user._id) : undefined;

    return this.letterService.sealLetter(input, clientIp, authUserId);
  }

 // Unsell Letter for Public Vault
  @Query(() => [LetterType])
  async publicLetters(): Promise<LetterType[]> {
    return this.letterService.getPublicLetters();
  }

  // Unseal my Letter by id
  @Query(() => LetterType, { nullable: true })
  async getMyLetterById(@Args("_id") _id: string): Promise<LetterType> {
    // console.log("from resolver", _id)
    return this.letterService.findById(_id);
  }

 
}