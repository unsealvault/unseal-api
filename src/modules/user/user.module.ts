import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { UserService } from "./user.service";
import { UserResolver } from "./user.resolver";
import { User, UserSchema } from "./user.schema";

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
    // ✅ ডুপ্লিকেট ফিক্স: এখানে আগে JwtModule.register(...) আলাদা করে ছিল (AuthModule-এও একই JwtModule ছিল)।
    // UserModule-এ JwtService কোথাও ব্যবহার হয় না, তাই এটা সরানো হয়েছে।
    // (সাথে 'access-secret' নামের দুর্বল fallback secret-ও চলে গেছে — JWT sign/verify এখন শুধু AuthModule-এ)
    // এবং AuthModule-এর সাথে circular ইমপোর্টও সরানো হয়েছে (ওপরে AuthModule-এর কমেন্ট দেখুন)।
  ],
  providers: [UserService, UserResolver],
  exports: [UserService],
})
export class UserModule {}
