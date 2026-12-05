import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { UserService } from "./user.service";
import { UserResolver } from "./user.resolver";
import { User, UserSchema } from "./user.schema";
import { Letter, LetterSchema } from "../letter/letter.schema";
import {
  LetterNotification,
  LetterNotificationSchema,
} from "../letter/letter-notification.schema";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      // অ্যাকাউন্ট মোছার সময় ইউজারের চিঠি ও তার pending notification মুছতে লাগে
      { name: Letter.name, schema: LetterSchema },
      { name: LetterNotification.name, schema: LetterNotificationSchema },
    ]),
    // ✅ ডুপ্লিকেট ফিক্স: এখানে আগে JwtModule.register(...) আলাদা করে ছিল (AuthModule-এও একই JwtModule ছিল)।
    // UserModule-এ JwtService কোথাও ব্যবহার হয় না, তাই এটা সরানো হয়েছে।
    // (সাথে 'access-secret' নামের দুর্বল fallback secret-ও চলে গেছে — JWT sign/verify এখন শুধু AuthModule-এ)
    // এবং AuthModule-এর সাথে circular ইমপোর্টও সরানো হয়েছে (ওপরে AuthModule-এর কমেন্ট দেখুন)।
  ],
  providers: [UserService, UserResolver],
  exports: [UserService],
})
export class UserModule {}
