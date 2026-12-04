import { Module } from "@nestjs/common";
import { PassportModule } from "@nestjs/passport";
import { JwtModule } from "@nestjs/jwt";
import { JwtStrategy } from "./jwt.strategy";
import { AuthService } from "./auth.service";
import { UserModule } from "../user/user.module"; 
import { MongooseModule } from '@nestjs/mongoose';
import { AuthResolver } from './auth.resolver'; 
import { User, UserSchema } from "../user/user.schema";
import { MailModule } from "../mail/mail.module";
import config from "src/config";

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
    PassportModule,
    JwtModule.register({
      secret: config.jwt_access_secret,
    }), 
    UserModule, 
    MailModule,
  ],
  providers: [AuthService, AuthResolver, JwtStrategy],
  exports: [AuthService],
})
export class AuthModule {}
