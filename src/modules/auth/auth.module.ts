import { Module, forwardRef } from "@nestjs/common";
import { PassportModule } from "@nestjs/passport";
import { JwtModule } from "@nestjs/jwt";
import { JwtStrategy } from "./jwt.strategy";
import { AuthService } from "./auth.service";
import { UserModule } from "../user/user.module"; 
import { MongooseModule } from '@nestjs/mongoose';
import { AuthResolver } from './auth.resolver'; 
import { User, UserSchema } from "../user/user.schema";
import { MailService } from "../mail/mail.service";
import config from "src/config";

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
    PassportModule,
    JwtModule.register({
      secret: config.jwt_access_secret,
    }),
    forwardRef(() => UserModule),
  ],
  providers: [AuthService, AuthResolver, JwtStrategy, MailService],
  exports: [AuthService],
})
export class AuthModule {}
