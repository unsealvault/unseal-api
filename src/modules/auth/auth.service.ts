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
import { OAuth2Client } from "google-auth-library";
import { StatusCodes } from "http-status-codes";
import { User } from "../user/user.schema";
import { InjectModel } from "@nestjs/mongoose";
import { HydratedDocument, Model } from "mongoose";
import {
  AuthMessageResponse,
  ChangePasswordInput,
  ForgotPasswordInput,
  GoogleLoginInput,
  LoginInput,
  ResendVerificationInput,
  ResetPasswordInput,
  SignUpInput,
  VerifyEmailInput,
} from "./dto/auth.dto";
import { STATUS } from "../user/user.constant";
import { MailService } from "../mail/mail.service";
import { hasMailServer, isDisposableEmail } from "./email-validation";
import { normalizeEmail, sha256Hex } from "../../common/utils";
import config from "src/config";
import { ACCESS_TOKEN_TTL, REFRESH_TOKEN_TTL } from "./auth-cookie";

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা
const RESEND_COOLDOWN_MS = 60 * 1000; // ৬০ সেকেন্ডে একবারের বেশি নয়
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // ১ ঘণ্টা

// reset token সফল হলে/পাসওয়ার্ড বদলালে এই ফিল্ডগুলো মুছে ফেলা হয় (single-use)
const CLEAR_RESET_FIELDS = {
  passwordResetTokenHash: 1,
  passwordResetExpires: 1,
  passwordResetSentAt: 1,
} as const;

// ✅ ডুপ্লিকেট ফিক্স: আগে এখানে লোকাল `sha256` হেল্পার ছিল (payment.service.ts-এ আলাদা কপি)।
// এখন দুই জায়গাই src/common/utils.ts-এর sha256Hex ব্যবহার করে।

// ✅ ফিক্স: পাসওয়ার্ড hash-এর salt rounds আগে কোডে হার্ডকোড `10` ছিল, অথচ .env-এ BCRYPT_SALT_ROUNDS ছিল
// যেটা কেউ পড়ত না। এখন env থেকে নেওয়া হয়; না থাকলে আগের মতোই 10।
const BCRYPT_SALT_ROUNDS = Number(config.bcrypt_salt_rounds) || 10;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleClient = new OAuth2Client();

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

    // suspend করা অ্যাকাউন্টে লগইন নয় (password সঠিক হওয়ার পরেই বলা হয়, তাই অন্যের অ্যাকাউন্টের স্ট্যাটাস জানা যায় না)
    if ((user.status ?? STATUS.Active) !== STATUS.Active) {
      throw new UnauthorizedException(
        "This account has been suspended. Please contact support.",
      );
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
  // LOGIN WITH GOOGLE  (Google Identity Services-এর ID token যাচাই করে)
  // ==================================================
  // লিংক করার নিয়ম:
  //   ১) googleId মিললে সেই অ্যাকাউন্ট।
  //   ২) না মিললে, Google যে ইমেইল verified বলেছে সেই ইমেইলের অ্যাকাউন্ট থাকলে googleId জুড়ে দেওয়া হয়।
  //      ⚠️ ওই অ্যাকাউন্ট unverified হলে (কেউ অন্যের ইমেইলে আগে রেজিস্টার করে রেখেছিল) তার পাসওয়ার্ড বদলে
  //      অচল করা হয় ও session বাতিল হয় — নইলে সেই পাসওয়ার্ড দিয়ে আসল মালিকের অ্যাকাউন্টে ঢোকা যেত।
  //   ৩) কিছুই না মিললে নতুন (verified) অ্যাকাউন্ট; পাসওয়ার্ড কেউ-জানে-না এমন random
  //      (পরে "Forgot password" দিয়ে চাইলে পাসওয়ার্ডও সেট করা যাবে)।
  async loginWithGoogle(input: GoogleLoginInput) {
    const clientId = config.google_client_id;
    if (!clientId) {
      throw new ServiceUnavailableException(
        "Google login is not available right now.",
      );
    }

    let payload;
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken: input.idToken,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException(
        "Google sign-in failed. Please try again.",
      );
    }

    if (!payload?.sub || !payload.email || !payload.email_verified) {
      throw new UnauthorizedException(
        "Your Google account's email address is not verified.",
      );
    }

    const googleId = payload.sub;
    const email = normalizeEmail(payload.email);

    let user: HydratedDocument<User> | null = await this.userModel.findOne({
      googleId,
      isDeleted: false,
    });

    if (!user) {
      const byEmail = await this.userModel.findOne({
        email,
        isDeleted: false,
      });

      if (byEmail) {
        if (byEmail.googleId && byEmail.googleId !== googleId) {
          throw new ConflictException(
            "This email is already linked to a different Google account.",
          );
        }

        const update: Record<string, any> = { $set: { googleId } };
        if (!byEmail.isEmailVerified) {
          update.$set.isEmailVerified = true;
          update.$set.password = await bcrypt.hash(
            randomBytes(32).toString("hex"),
            BCRYPT_SALT_ROUNDS,
          );
          update.$inc = { tokenVersion: 1 };
          update.$unset = {
            emailVerificationTokenHash: 1,
            emailVerificationExpires: 1,
            emailVerificationSentAt: 1,
          };
        }

        user = await this.userModel.findOneAndUpdate(
          { _id: byEmail._id, isDeleted: false },
          update,
          { new: true },
        );
      } else {
        try {
          user = await new this.userModel({
            email,
            googleId,
            name: payload.name?.trim().slice(0, 60) || undefined,
            profilePhoto: payload.picture || undefined,
            isEmailVerified: true,
            password: await bcrypt.hash(
              randomBytes(32).toString("hex"),
              BCRYPT_SALT_ROUNDS,
            ),
          }).save();
        } catch (error: any) {
          // একই মুহূর্তে আরেকটা request অ্যাকাউন্ট বানিয়ে ফেলেছে
          if (error?.code !== 11000) {
            throw new InternalServerErrorException(
              "Failed to sign in with Google.",
            );
          }
          user = await this.userModel.findOne({ googleId, isDeleted: false });
        }
      }
    }

    if (!user) {
      throw new UnauthorizedException(
        "Google sign-in failed. Please try again.",
      );
    }

    if ((user.status ?? STATUS.Active) !== STATUS.Active) {
      throw new UnauthorizedException(
        "This account has been suspended. Please contact support.",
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

    let payload: { _id?: string; type?: string; tv?: number };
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

    // suspend হলে বা tokenVersion বদলে গেলে (পাসওয়ার্ড change/reset) পুরনো refresh token আর চলবে না
    if ((user.status ?? STATUS.Active) !== STATUS.Active) {
      throw new UnauthorizedException("Account suspended");
    }
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      throw new UnauthorizedException("Session expired");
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
        tv: user.tokenVersion ?? 0,
      },
      { expiresIn: ACCESS_TOKEN_TTL },
    );

    const refreshToken = this.jwtService.sign(
      { _id: user._id, type: "refresh", tv: user.tokenVersion ?? 0 },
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
  // সফল হলে tokenVersion +1 (সব ডিভাইসের পুরনো token অচল), আর এই ডিভাইসের জন্য নতুন token ফেরত দেওয়া হয়
  // যাতে ইউজার নিজে logout না হয়ে যায় — resolver সেগুলো cookie-তে বসায়।
  async changePassword(
    userId: string,
    input: ChangePasswordInput,
  ): Promise<{
    response: AuthMessageResponse;
    accessToken: string;
    refreshToken: string;
  }> {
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

    const hashed = await bcrypt.hash(input.newPassword, BCRYPT_SALT_ROUNDS);
    const updated = await this.userModel.findOneAndUpdate(
      { _id: user._id, isDeleted: false },
      {
        $set: { password: hashed },
        $inc: { tokenVersion: 1 },
        $unset: CLEAR_RESET_FIELDS, // আগের কোনো pending reset লিংক থাকলে সেটাও বাতিল
      },
      { new: true },
    );
    if (!updated) {
      throw new UnauthorizedException("User not found");
    }

    const { accessToken, refreshToken } = this.issueTokens(updated, "");

    return {
      response: {
        statusCode: StatusCodes.OK,
        success: true,
        message: "Your password has been updated.",
      },
      accessToken,
      refreshToken,
    };
  }

  // ==================================================
  // FORGOT PASSWORD  (ইমেইল আছে কি না প্রকাশ করে না)
  // ==================================================
  async requestPasswordReset(
    input: ForgotPasswordInput,
  ): Promise<AuthMessageResponse> {
    const response: AuthMessageResponse = {
      statusCode: StatusCodes.OK,
      success: true,
      message:
        "If an account with this email exists, we've sent a link to reset your password.",
    };

    const user = await this.userModel.findOne({
      email: normalizeEmail(input.email),
      isDeleted: false,
    });

    // unverified / suspended অ্যাকাউন্টে reset নয়; cooldown চললেও চুপচাপ একই উত্তর
    if (
      !user ||
      !user.isEmailVerified ||
      (user.status ?? STATUS.Active) !== STATUS.Active ||
      (user.passwordResetSentAt &&
        Date.now() - user.passwordResetSentAt.getTime() < RESEND_COOLDOWN_MS)
    ) {
      return response;
    }

    // ইচ্ছে করেই await নয়: নইলে "ইমেইল পাঠানোর সময়" মেপে বোঝা যেত অ্যাকাউন্ট আছে কি না।
    // ব্যর্থ হলে শুধু log; ইউজার আবার চেষ্টা করতে পারবে।
    void this.sendPasswordReset(user).catch((error) =>
      this.logger.error(
        `Password reset email failed for user ${user._id}: ${error instanceof Error ? error.message : error}`,
      ),
    );

    return response;
  }

  // ==================================================
  // RESET PASSWORD  (single-use, atomic; সব পুরনো session বাতিল)
  // ==================================================
  async resetPassword(input: ResetPasswordInput): Promise<AuthMessageResponse> {
    const hashed = await bcrypt.hash(input.newPassword, BCRYPT_SALT_ROUNDS);

    // এক query-তে যাচাই + পাসওয়ার্ড বদল + token মুছে ফেলা + tokenVersion +1 => লিংক দুবার চলে না
    const user = await this.userModel.findOneAndUpdate(
      {
        passwordResetTokenHash: sha256Hex(input.token),
        passwordResetExpires: { $gt: new Date() },
        isDeleted: false,
      },
      {
        $set: { password: hashed },
        $inc: { tokenVersion: 1 },
        $unset: CLEAR_RESET_FIELDS,
      },
      { new: true },
    );

    if (!user) {
      throw new BadRequestException(
        "This password reset link is invalid or has expired.",
      );
    }

    return {
      statusCode: StatusCodes.OK,
      success: true,
      message: "Your password has been reset. You can now log in.",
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

  /** reset token বানায় (আগেরটা বাতিল হয়), hash সেভ করে, ইমেইল পাঠায় */
  private async sendPasswordReset(user: User): Promise<void> {
    const rawToken = randomBytes(32).toString("hex"); // ইমেইলে যাবে
    const now = new Date();

    await this.userModel.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordResetTokenHash: sha256Hex(rawToken), // DB-তে শুধু hash
          passwordResetExpires: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
          passwordResetSentAt: now,
        },
      },
    );

    const link = `${config.frontend_url.replace(/\/$/, "")}/reset-password?token=${rawToken}`;
    const sent = await this.mailService.sendPasswordResetEmail(
      user.email,
      user.name || "",
      link,
    );
    if (!sent) {
      this.logger.error(`Password reset email failed for user ${user._id}`);
    }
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
