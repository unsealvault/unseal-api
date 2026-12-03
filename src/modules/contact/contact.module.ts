import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { MailModule } from "../mail/mail.module";
import { Contact, ContactSchema } from "./contact.schema";
import { ContactResolver } from "./contact.resolver";
import { ContactService } from "./contact.service";

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Contact.name, schema: ContactSchema }]),
    MailModule, // ✅ ডুপ্লিকেট ফিক্স: MailService এখন আলাদা provider নয়, MailModule থেকে আসে
  ],
  providers: [ContactService, ContactResolver],
})
export class ContactModule {}
