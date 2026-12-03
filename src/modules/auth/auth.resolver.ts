// auth.resolver.ts
import { Resolver, Mutation, Args, Context, Query } from "@nestjs/graphql";
import { AuthService } from "./auth.service";
import {
  AuthMessageResponse,
  AuthResponse,
  ChangePasswordInput,
  LoginInput,
  ResendVerificationInput,
  SignUpInput,
  VerifyEmailInput,
} from "./dto/auth.dto"; 
import { User } from "../user/user.schema";
import { UnauthorizedException, UseGuards } from "@nestjs/common";
import { GqlAuthGuard } from "./auth.guard";
import { CurrentUser } from "../user/current-user.decorator";
import config from "src/config";

@Resolver()
export class AuthResolver {
  constructor(private readonly authService: AuthService) { }

  // SIGN UP — শুধু অ্যাকাউন্ট তৈরি + verification mail; cookie/token সেট হয় না
  @Mutation(() => AuthMessageResponse)
  async signUp(@Args('input') input: SignUpInput): Promise<AuthMessageResponse> {
    return this.authService.signUp(input);
  }

  // VERIFY EMAIL (ইমেইলের লিংক থেকে ফ্রন্টএন্ড এটা কল করবে)
  @Mutation(() => AuthMessageResponse)
  async verifyEmail(@Args('input') input: VerifyEmailInput): Promise<AuthMessageResponse> {
    return this.authService.verifyEmail(input);
  }

  // RESEND VERIFICATION EMAIL
  @Mutation(() => AuthMessageResponse)
  async resendVerificationEmail(
    @Args('input') input: ResendVerificationInput,
  ): Promise<AuthMessageResponse> {
    return this.authService.resendVerification(input);
  }

  // LOGIN
  @Mutation(() => AuthResponse)
  async login(@Args("loginInput") loginInput: LoginInput, @Context() context: any,): Promise<AuthResponse> {
    const result = await this.authService.login(loginInput);

    // console.log('login result...', result.accessToken)

    // কুকি সেট
    this.setAuthCookies(context, result.accessToken, result.refreshToken);

    return result;
  }

  // CHANGE PASSWORD (লগইন লাগবে; userId JWT থেকে)
  @Mutation(() => AuthMessageResponse)
  @UseGuards(GqlAuthGuard)
  async changeMyPassword(
    @CurrentUser() user: User,
    @Args('input') input: ChangePasswordInput,
  ): Promise<AuthMessageResponse> {
    return this.authService.changePassword(user._id.toString(), input);
  }

  // ME QUERY
  @Query(() => User, { name: "me" })
  @UseGuards(GqlAuthGuard)
  async getMe(@CurrentUser() user: User) {
    if (!user) {
      throw new UnauthorizedException("User not found");
    }
    const result = await this.authService.getMe(user._id.toString());
    return result;
  }

  private setAuthCookies(context: any, accessToken: string, refreshToken: string) {
    if (!context?.res?.cookie) return;

    const isProduction = config.NODE_ENV === 'production'; // ✅ process.env সরাসরি না পড়ে src/config থেকে

    const cookieOptions = {
      httpOnly: true,
      secure: isProduction, // লাইভ সার্ভারে (HTTPS) true হবে
      sameSite: 'lax' as const,
      path: "/",
      // ...(isProduction && { domain: '.unsealme.com' }),
    };

    // Access Token (15 মিনিট)
    context.res.cookie("accessToken", accessToken, {
      ...cookieOptions,
      maxAge: 15 * 60 * 1000,
    });

    // Refresh Token (7 দিন)
    context.res.cookie("refreshToken", refreshToken, {
      ...cookieOptions,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
}