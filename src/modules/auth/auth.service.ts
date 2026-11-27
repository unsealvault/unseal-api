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
import { createHash, randomBytes } from "crypto";
import { GraphQLError } from "graphql";
import { StatusCodes } from "http-status-codes";
import { User } from "../user/user.schema";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import {
  AuthMessageResponse,
  LoginInput,
  ResendVerificationInput,
  SignUpInput,
  VerifyEmailInput,
} from "./dto/auth.dto";
import { MailService } from "../mail/mail.service";
import { hasMailServer, isDisposableEmail } from "./email-validation";

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা
const RESEND_COOLDOWN_MS = 60 * 1000; // ৬০ সেকেন্ডে একবারের বেশি নয়

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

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
    const normalizedEmail = email.toLowerCase().trim();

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

    const hashedPassword = await bcrypt.hash(password, 10);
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
    const tokenHash = sha256(input.token);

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
    const normalizedEmail = input.email.toLowerCase().trim();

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
    const normalizedEmail = email.toLowerCase().trim();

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

    const payload = {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    };

    const accessToken = this.jwtService.sign(payload, { expiresIn: "7d" });
    const refreshToken = this.jwtService.sign(payload, { expiresIn: "7d" });

    return {
      statusCode: StatusCodes.OK,
      success: true,
      message: "User logged in successfully",
      accessToken,
      refreshToken,
      user,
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
          emailVerificationTokenHash: sha256(rawToken), // DB-তে শুধু hash
          emailVerificationExpires: new Date(now.getTime() + VERIFICATION_TTL_MS),
          emailVerificationSentAt: now,
        },
      },
    );

    const baseUrl = process.env.FRONTEND_URL || "http://localhost:3000";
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
