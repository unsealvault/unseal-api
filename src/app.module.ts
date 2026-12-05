import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import config from "./config";
import { ApolloDriver, ApolloDriverConfig } from "@nestjs/apollo";
import { GraphQLModule } from "@nestjs/graphql";
import { join } from "path";
import { UserModule } from "./modules/user/user.module";
import { AuthModule } from "./modules/auth/auth.module";
import { LetterModule } from "./modules/letter/letter.module";
import { ScheduleModule } from "@nestjs/schedule";
import { PaymentModule } from "./modules/payment/payment.module"; 
import { ContactModule } from "./modules/contact/contact.module";
import { CryptoModule } from "./modules/crypto/crypto.module";
import { ThrottlerModule } from "@nestjs/throttler";
import { APP_GUARD } from "@nestjs/core";
import { GqlThrottlerGuard } from "./common/throttle/gql-throttler.guard";
import { DEFAULT_LIMIT } from "./common/throttle/throttle.config";
import { CaptchaModule } from "./modules/captcha/captcha.module";

@Module({
  imports: [
    ScheduleModule.forRoot(), 
    ThrottlerModule.forRoot({ throttlers: [{ name: "default", ...DEFAULT_LIMIT }] }),
    CaptchaModule,
 

    // MongoDB Atlas connection setup using Mongoose
    MongooseModule.forRoot(config.db_url as string),

    // GraphQL setup
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: join(process.cwd(), "src/schema.gql"),
      sortSchema: true,
      playground: true,
      context: ({ req, res }) => ({ req, res }),
    }),
    CryptoModule,
    UserModule,
    AuthModule,
    LetterModule,
    PaymentModule,
    ContactModule,
  ],
  // গ্লোবাল guard — resolver/controller আলাদা করে guard না দিলেও সবখানে প্রযোজ্য
  providers: [{ provide: APP_GUARD, useClass: GqlThrottlerGuard }],
})
export class AppModule { }
