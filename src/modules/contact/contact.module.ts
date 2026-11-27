import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { MailService } from "../mail/mail.service";
import { Contact, ContactSchema } from "./contact.schema";
import { ContactResolver } from "./contact.resolver";
import { ContactService } from "./contact.service";

@Module({
  imports: [MongooseModule.forFeature([{ name: Contact.name, schema: ContactSchema }])],
  providers: [ContactService, ContactResolver, MailService],
})
export class ContactModule {}
