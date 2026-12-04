// auth.service.ts
import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { UserService } from "../user/user.service";
import * as bcrypt from "bcrypt";
import { randomBytes } from "crypto";
import { GraphQLError } from "graphql";
import { StatusCodes } from "http-status-codes";
import { User } from "../user/user.schema";
import { InjectModel } from "@nestjs/mongoose";
import { HydratedDocument, Model } from "mongoose";
import {
  AuthMessageResponse,
  ChangePasswordInput,
  LoginInput,
  ResendVerificationInput,
  SignUpInput,
  VerifyEmailInput,
} from "./dto/auth.dto";
import { MailService } from "../mail/mail.service";
import { hasMailServer, isDisposableEmail } from "./email-validation";
import { normalizeEmail, sha256Hex } from "../../common/utils";
import config from "src/config";
import { ACCESS_TOKEN_TTL, REFRESH_TOKEN_TTL } from "./auth-cookie";

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা
const RESEND_COOLDOWN_MS = 60 * 1000; // ৬০ সেকেন্ডে একবারের বেশি নয়

// ✅ ডুপ্লিকেট ফিক্স: আগে এখানে লোকাল `sha256` হেল্পার ছিল (payment.service.ts-এ আলাদা কপি)।
// এখন দুই জায়গাই src/common/utils.ts-এর sha256Hex ব্যবহার করে।

// ✅ ফিক্স: পাসওয়ার্ড hash-এর salt rounds আগে কোডে হার্ডকোড `10` ছিল, অথচ .env-এ BCRYPT_SALT_ROUNDS ছিল
// যেটা কেউ পড়ত না। এখন env থেকে নেওয়া হয়; না থাকলে আগের মতোই 10।
const BCRYPT_SALT_ROUNDS = Number(config.bcrypt_salt_rounds) || 10;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private userService: UserService,
    @InjectModel(User.name) private userModel: Model<User>,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
  ) { }

  // ==================================================
  // SIGN UP  (account তৈরি হয়, কিন্তু login/token দেওয়া হয় না)
  // ==================================================
  async signUp(input: SignUpInput): Promise<AuthMessageResponse> {
    const { email, password, name } = input;
    const normalizedEmail = normalizeEmail(email);

    const domain = normalizedEmail.split("@")[1] || "";
    if (isDisposableEmail(domain)) {
      throw new BadRequestException(
        "Temporary email addresses are not allowed. Please use a permanent email.",
      );
    }
    if (!(await hasMailServer(domain))) {
      throw new BadRequestException(
        "This email domain cannot receive emails. Please check the address.",
      );
    }

    const existingUser = await this.userModel.findOne({
      email: normalizedEmail,
      isDeleted: false,
    });

    // verified অ্যাকাউন্ট থাকলে আগের মতোই conflict
    if (existingUser?.isEmailVerified) {
      throw new ConflictException("This email is already registered.");
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    let user: User;

    if (existingUser) {
      // আগের রেজিস্ট্রেশন verify হয়নি: নতুন সাবমিশন দিয়ে আপডেট করে নতুন লিংক পাঠানো হবে।
      // (পুরনো password রেখে দিলে অন্যের ইমেইল দিয়ে কেউ আগে থেকে পাসওয়ার্ড সেট করে রাখতে পারত)
      existingUser.password = hashedPassword;
      if (name?.trim()) existingUser.name = name.trim();
      user = await existingUser.save();
    } else {
      try {
        user = await new this.userModel({
          email: normalizedEmail,
          password: hashedPassword,
          name: name?.trim(),
          isEmailVerified: false,
        }).save();
      } catch (error: any) {
        if (error?.code === 11000) {
          throw new ConflictException("This email is already registered.");
        }
        throw new InternalServerErrorException("Failed to register user.");
      }
    }

    if (!this.isOnCooldown(user)) {
      const sent = await this.sendVerification(user);
      if (!sent) {
        // account তৈরি হয়েছে; ইউজার resend করতে পারবে
        throw new ServiceUnavailableException(
          "Account created, but we could not send the verification email. Please use \"Resend verification email\".",
        );
      }
    }

    return {
      statusCode: StatusCodes.CREATED,
      success: true,
      message: "Account created. Please check your email to verify your account.",
    };
  }

  // ==================================================
  // VERIFY EMAIL  (single-use, atomic)
  // ==================================================
  async verifyEmail(input: VerifyEmailInput): Promise<AuthMessageResponse> {
    const tokenHash = sha256Hex(input.token);

    // এক query-তে যাচাই + verified + token মুছে ফেলা => দুবার ব্যবহার করা যায় না (race-safe)
    const user = await this.userModel.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: { $gt: new Date() },
        isDeleted: false,
      },
      {
        $set: { isEmailVerified: true },
        $unset: {
          emailVerificationTokenHash: 1,
          emailVerificationExpires: 1,
          emailVerificationSentAt: 1,
        },
      },
      { new: true },
    );

    if (!user) {
      throw new BadRequestException(
        "This verification link is invalid or has expired.",
      );
    }

    return {
      statusCode: StatusCodes.OK,
      success: true,
      message: "Your email has been verified. You can now log in.",
    };
  }

  // ==================================================
  // RESEND VERIFICATION  (ইমেইল আছে কি না প্রকাশ করে না)
  // ==================================================
  async resendVerification(
    input: ResendVerificationInput,
  ): Promise<AuthMessageResponse> {
    const normalizedEmail = normalizeEmail(input.email);

    const response: AuthMessageResponse = {
      statusCode: StatusCodes.OK,
      success: true,
      message:
        "If an account with this email exists and is not verified yet, a new verification link has been sent.",
    };

    const user = await this.userModel.findOne({
      email: normalizedEmail,
      isDeleted: false,
    });

    if (!user || user.isEmailVerified || this.isOnCooldown(user)) {
      return response;
    }

    await this.sendVerification(user);
    return response;
  }

  // ==================================================
  // LOGIN
  // ==================================================
  async login(loginInput: LoginInput) {
    const { email, password } = loginInput;
    const normalizedEmail = normalizeEmail(email);

    const user = await this.userModel.findOne({
      email: normalizedEmail,
      isDeleted: false,
    });

    if (!user) {
      throw new UnauthorizedException("Email or password is incorrect");
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException("Email or password is incorrect");
    }

    // password সঠিক হওয়ার পরেই verification চেক (এতে অন্যের ইমেইলের স্ট্যাটাস জানা যায় না)
    if (!user.isEmailVerified) {
      throw new GraphQLError(
        "Please verify your email address before logging in.",
        { extensions: { code: "EMAIL_NOT_VERIFIED" } },
      );
    }

    return this.issueTokens(user, "User logged in successfully");
  }

  // ==================================================
  // REFRESH TOKEN  (cookie-র refreshToken দিয়ে নতুন access + refresh token — rotation)
  // ==================================================
  async refreshTokens(refreshToken?: string) {
    if (!refreshToken) {
      throw new UnauthorizedException("Refresh token missing");
    }

    let payload: { _id?: string; type?: string };
    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: config.jwt_refresh_secret,
      });
    } catch {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }

    // শুধু `type: "refresh"` token-ই চলবে (access token দিয়ে refresh করা যাবে না)
    if (payload?.type !== "refresh" || !payload._id) {
      throw new UnauthorizedException("Invalid refresh token");
    }

    // ইউজার এখনো আছে কিনা + role/name নতুন করে DB থেকে নেওয়া হয়
    const user = await this.userModel.findOne({
      _id: payload._id,
      isDeleted: false,
    });
    if (!user || !user.isEmailVerified) {
      throw new UnauthorizedException("User not found");
    }

    return this.issueTokens(user, "Token refreshed successfully");
  }

  // access (১৫ মিনিট) + refresh (৭ দিন, আলাদা secret) token তৈরি — login আর refresh দুটোই এটা ব্যবহার করে
  private issueTokens(user: HydratedDocument<User>, message: string) {
    const accessToken = this.jwtService.sign(
      {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        type: "access",
      },
      { expiresIn: ACCESS_TOKEN_TTL },
    );

    const refreshToken = this.jwtService.sign(
      { _id: user._id, type: "refresh" },
      { secret: config.jwt_refresh_secret, expiresIn: REFRESH_TOKEN_TTL },
    );

    return {
      statusCode: StatusCodes.OK,
      success: true,
      message,
      accessToken,
      refreshToken,
      user,
    };
  }

  // ==================================================
  // CHANGE PASSWORD (লগইন করা ইউজার, বর্তমান পাসওয়ার্ড দিয়ে যাচাই)
  // ==================================================
  async changePassword(
    userId: string,
    input: ChangePasswordInput,
  ): Promise<AuthMessageResponse> {
    const user = await this.userModel.findById(userId);

    if (!user || user.isDeleted) {
      throw new UnauthorizedException("User not found");
    }

    const isCurrentValid = await bcrypt.compare(
      input.currentPassword,
      user.password,
    );
    if (!isCurrentValid) {
      throw new BadRequestException("Current password is incorrect");
    }

    if (input.currentPassword === input.newPassword) {
      throw new BadRequestException(
        "New password must be different from your current password",
      );
    }

    user.password = await bcrypt.hash(input.newPassword, BCRYPT_SALT_ROUNDS);
    await user.save();

    return {
      statusCode: StatusCodes.OK,
      success: true,
      message: "Your password has been updated.",
    };
  }

  async getMe(userId: string) {
    const user = await this.userService.findUserById(userId);

    if (!user) {
      throw new UnauthorizedException("User not found");
    }

    return user;
  }

  // ==================================================
  // HELPERS
  // ==================================================
  private isOnCooldown(user: User): boolean {
    return (
      !!user.emailVerificationSentAt &&
      Date.now() - user.emailVerificationSentAt.getTime() < RESEND_COOLDOWN_MS
    );
  }

  /** নতুন token বানায় (পুরনোটা বাতিল হয়), hash সেভ করে, ইমেইল পাঠায় */
  private async sendVerification(user: User): Promise<boolean> {
    const rawToken = randomBytes(32).toString("hex"); // ইমেইলে যাবে
    const now = new Date();

    await this.userModel.updateOne(
      { _id: user._id },
      {
        $set: {
          emailVerificationTokenHash: sha256Hex(rawToken), // DB-তে শুধু hash
          emailVerificationExpires: new Date(now.getTime() + VERIFICATION_TTL_MS),
          emailVerificationSentAt: now,
        },
      },
    );

    const baseUrl = config.frontend_url; // ✅ localhost fallback এখন src/config-এ (এক জায়গায়)
    const link = `${baseUrl.replace(/\/$/, "")}/verify-email?token=${rawToken}`;

    const sent = await this.mailService.sendVerificationEmail(
      user.email,
      user.name || "",
      link,
    );
    if (!sent) {
      this.logger.error(`Verification email failed for user ${user._id}`);
    }
    return sent;
  }
}
