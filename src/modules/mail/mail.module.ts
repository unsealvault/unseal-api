import { Module } from "@nestjs/common";
import { MailService } from "./mail.service";

// ✅ ডুপ্লিকেট ফিক্স (api): আগে MailService তিনটা মডিউলে (AuthModule, LetterModule, ContactModule)
// আলাদা আলাদা provider হিসেবে লেখা ছিল, ফলে তিনটা আলাদা instance (এবং তিনটা Resend client) তৈরি হতো।
// এখন একটাই মডিউল থেকে এক্সপোর্ট হয়; যে মডিউলে লাগবে সে MailModule ইমপোর্ট করবে।
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
