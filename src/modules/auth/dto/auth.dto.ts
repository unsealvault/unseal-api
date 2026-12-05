import { InputType, Field, ObjectType, Int } from '@nestjs/graphql';
import { IsEmail, IsNotEmpty, MinLength, MaxLength, IsOptional, IsString, Length } from 'class-validator';
import { User } from '../../user/user.schema';

@InputType()
export class SignUpInput {
  @Field(() => String)
  @IsEmail({}, { message: 'A valid email address is required' })
  @IsNotEmpty({ message: 'Email cannot be empty' })
  email!: string;

  @Field(() => String)
  @IsString({ message: 'Password must be a string' })
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @IsNotEmpty({ message: 'Password cannot be empty' })
  password!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString({ message: 'Name must be a string' })
  name?: string;
}

@ObjectType()
export class AuthResponse {
  @Field(() => Int)
  statusCode!: number;

  @Field(() => Boolean)
  success!: boolean;

  @Field(() => String)
  message!: string;

  @Field(() => String)
  accessToken!: string;

  @Field(() => String)
  refreshToken!: string;

  @Field(() => User)
  user!: User;
}


@InputType()
export class LoginInput {
  @Field()
  @IsEmail({}, { message: 'A valid email address is required' })
  @IsNotEmpty()
  email!: string;

  @Field()
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  password!: string;
}

// signUp / verifyEmail / resend — এগুলোতে কোনো token বা user ফেরত যায় না
@ObjectType()
export class AuthMessageResponse {
  @Field(() => Int)
  statusCode!: number;

  @Field(() => Boolean)
  success!: boolean;

  @Field(() => String)
  message!: string;
}

@InputType()
export class VerifyEmailInput {
  @Field(() => String)
  @IsString()
  @Length(64, 64, { message: 'Invalid verification token' })
  token!: string;
}

// bcrypt শুধু প্রথম ৭২ বাইট ব্যবহার করে; তাই এর বেশি লম্বা পাসওয়ার্ড নেওয়া হয় না
@InputType()
export class ChangePasswordInput {
  @Field(() => String)
  @IsString()
  @IsNotEmpty({ message: 'Current password is required' })
  currentPassword!: string;

  @Field(() => String)
  @IsString({ message: 'Password must be a string' })
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(72, { message: 'Password must be at most 72 characters long' })
  newPassword!: string;
}

@InputType()
export class ResendVerificationInput {
  @Field(() => String)
  @IsEmail({}, { message: 'A valid email address is required' })
  @IsNotEmpty()
  email!: string;
}

// forgot password — ইমেইল আছে কি না প্রকাশ করা হয় না (শুধু generic message)
@InputType()
export class ForgotPasswordInput {
  @Field(() => String)
  @IsEmail({}, { message: 'A valid email address is required' })
  @IsNotEmpty()
  email!: string;
}

@InputType()
export class ResetPasswordInput {
  @Field(() => String)
  @IsString()
  @Length(64, 64, { message: 'Invalid reset token' })
  token!: string;

  @Field(() => String)
  @IsString({ message: 'Password must be a string' })
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(72, { message: 'Password must be at most 72 characters long' })
  newPassword!: string;
}

@InputType()
export class GoogleLoginInput {
  // Google Identity Services-এর `credential` (JWT ID token)
  @Field(() => String)
  @IsString()
  @IsNotEmpty({ message: 'Google credential is required' })
  @MaxLength(4096)
  idToken!: string;
}
