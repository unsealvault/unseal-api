// auth.resolver.ts
import { Resolver, Mutation, Args, Context, Query } from "@nestjs/graphql";
import { AuthService } from "./auth.service";
import {
  AuthMessageResponse,
  AuthResponse,
  ChangePasswordInput,
  ForgotPasswordInput,
  GoogleLoginInput,
  LoginInput,
  ResendVerificationInput,
  ResetPasswordInput,
  SignUpInput,
  VerifyEmailInput,
} from "./dto/auth.dto"; 
import { User } from "../user/user.schema";
import { UnauthorizedException, UseGuards } from "@nestjs/common";
import { GqlAuthGuard } from "./auth.guard";
import { CurrentUser } from "../user/current-user.decorator";
import { clearAuthCookies, setAuthCookies } from "./auth-cookie";
import { Throttle } from "@nestjs/throttler";
import { LIMITS } from "../../common/throttle/throttle.config";
import { TurnstileGuard } from "../captcha/turnstile.guard";

@Resolver()
export class AuthResolver {
  constructor(private readonly authService: AuthService) { }

  // SIGN UP — শুধু অ্যাকাউন্ট তৈরি + verification mail; cookie/token সেট হয় না
  // (যেকোনো ঠিকানায় mail যায় বলে: IP throttle + captcha)
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.signUp)
  @UseGuards(TurnstileGuard)
  async signUp(@Args('input') input: SignUpInput): Promise<AuthMessageResponse> {
    return this.authService.signUp(input);
  }

  // VERIFY EMAIL (ইমেইলের লিংক থেকে ফ্রন্টএন্ড এটা কল করবে) — captcha নয় (লিংকে ক্লিক করেই আসে), শুধু throttle
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.verifyEmail)
  async verifyEmail(@Args('input') input: VerifyEmailInput): Promise<AuthMessageResponse> {
    return this.authService.verifyEmail(input);
  }

  // RESEND VERIFICATION EMAIL (যেকোনো ঠিকানায় mail যায় বলে: IP throttle + captcha)
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.resendVerification)
  @UseGuards(TurnstileGuard)
  async resendVerificationEmail(
    @Args('input') input: ResendVerificationInput,
  ): Promise<AuthMessageResponse> {
    return this.authService.resendVerification(input);
  }

  // LOGIN — brute-force ঠেকাতে IP throttle + captcha
  @Mutation(() => AuthResponse)
  @Throttle(LIMITS.login)
  @UseGuards(TurnstileGuard)
  async login(@Args("loginInput") loginInput: LoginInput, @Context() context: any,): Promise<AuthResponse> {
    const result = await this.authService.login(loginInput);

    // console.log('login result...', result.accessToken)

    // কুকি সেট
    setAuthCookies(context?.res, result.accessToken, result.refreshToken);

    return result;
  }

  // LOGIN WITH GOOGLE — Google-এর signed ID token নিজেই প্রমাণ, তাই captcha নয়; শুধু IP throttle
  @Mutation(() => AuthResponse)
  @Throttle(LIMITS.googleLogin)
  async loginWithGoogle(
    @Args("input") input: GoogleLoginInput,
    @Context() context: any,
  ): Promise<AuthResponse> {
    const result = await this.authService.loginWithGoogle(input);
    setAuthCookies(context?.res, result.accessToken, result.refreshToken);
    return result;
  }

  // REFRESH TOKEN — access token মেয়াদ শেষ হলে ফ্রন্টএন্ড এটা কল করে (guard নেই: access token তখন expired)
  @Mutation(() => AuthResponse)
  @Throttle(LIMITS.refreshToken)
  async refreshToken(@Context() context: any): Promise<AuthResponse> {
    try {
      const result = await this.authService.refreshTokens(
        context?.req?.cookies?.refreshToken,
      );
      setAuthCookies(context?.res, result.accessToken, result.refreshToken);
      return result;
    } catch (error) {
      // refresh ব্যর্থ হলে পুরনো cookie রেখে লাভ নেই — মুছে দিই
      clearAuthCookies(context?.res);
      throw error;
    }
  }

  // LOGOUT — API-র সেট করা cookie শুধু API-ই মুছতে পারে (একই domain/path/options দিয়ে)
  // guard নেই: token expired হলেও logout করা যাবে
  @Mutation(() => AuthMessageResponse)
  async logout(@Context() context: any): Promise<AuthMessageResponse> {
    clearAuthCookies(context?.res);
    return {
      statusCode: 200,
      success: true,
      message: "Logged out successfully",
    };
  }

  // FORGOT PASSWORD (যেকোনো ঠিকানায় mail যায় বলে: IP throttle + captcha)
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.forgotPassword)
  @UseGuards(TurnstileGuard)
  async requestPasswordReset(
    @Args('input') input: ForgotPasswordInput,
  ): Promise<AuthMessageResponse> {
    return this.authService.requestPasswordReset(input);
  }

  // RESET PASSWORD (ইমেইলের লিংক থেকে) — captcha নয় (256-bit token-ই প্রমাণ), শুধু throttle
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.resetPassword)
  async resetPassword(
    @Args('input') input: ResetPasswordInput,
  ): Promise<AuthMessageResponse> {
    return this.authService.resetPassword(input);
  }

  // CHANGE PASSWORD (লগইন লাগবে; userId JWT থেকে)
  // সব ডিভাইসের পুরনো session বাতিল হয়; এই ডিভাইসে নতুন cookie বসে, তাই এখানে logout হয় না।
  @Mutation(() => AuthMessageResponse)
  @Throttle(LIMITS.changePassword)
  @UseGuards(GqlAuthGuard)
  async changeMyPassword(
    @CurrentUser() user: User,
    @Args('input') input: ChangePasswordInput,
    @Context() context: any,
  ): Promise<AuthMessageResponse> {
    const { response, accessToken, refreshToken } =
      await this.authService.changePassword(user._id.toString(), input);
    setAuthCookies(context?.res, accessToken, refreshToken);
    return response;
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
}
