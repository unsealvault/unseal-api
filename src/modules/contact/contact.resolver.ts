import { UseGuards } from "@nestjs/common";
import { Args, Context, Mutation, Query, Resolver } from "@nestjs/graphql";
import { GqlAuthGuard } from "../auth/auth.guard"; 
import { ContactService } from "./contact.service";
import { Contact, ContactStatus } from "./contact.schema";
import {
  ContactListInput,
  ContactListResponse,
  ContactResponse,
  SendContactInput,
} from "./dto/contact.input";
import { CurrentUser } from "../user/current-user.decorator";
import { Throttle } from "@nestjs/throttler";
import { LIMITS } from "../../common/throttle/throttle.config";
import { TurnstileGuard } from "../captcha/turnstile.guard";
import { getClientIp } from "../letter/client-ip";

@Resolver(() => Contact)
export class ContactResolver {
  constructor(private readonly contactService: ContactService) { }

  // Public — লগইন ছাড়াই যে কেউ পাঠাতে পারবে (auto-reply যেকোনো ঠিকানায় যায় বলে: throttle + captcha)
  @Mutation(() => ContactResponse)
  @Throttle(LIMITS.contact)
  @UseGuards(TurnstileGuard)
  sendContactMessage(
    @Args("input") input: SendContactInput,
    @Context() context: any,
    @CurrentUser() user: { _id?: unknown } | null,
  ): Promise<ContactResponse> {
    const req = context.req;

    const ip = getClientIp(req); // জাল X-Forwarded-For নয়, যাচাই-করা IP

    return this.contactService.sendMessage(input, {
      ip,
      userAgent: req.headers["user-agent"],
      userId: user?._id ? String(user._id) : undefined,
    });
  }

  // Admin only
  @Query(() => ContactListResponse, { name: "contactMessages" })
  @UseGuards(GqlAuthGuard)
  contactMessages(
    @Args("input", { type: () => ContactListInput, nullable: true })
    input: ContactListInput | null,
    @CurrentUser() user: { role?: string },
  ): Promise<ContactListResponse> {
    this.contactService.assertAdmin(user);
    return this.contactService.findAll(input ?? {});
  }

  // Admin only
  @Mutation(() => Contact)
  @UseGuards(GqlAuthGuard)
  updateContactStatus(
    @Args("id") id: string,
    @Args("status", { type: () => ContactStatus }) status: ContactStatus,
    @CurrentUser() user: { role?: string },
  ): Promise<Contact> {
    this.contactService.assertAdmin(user);
    return this.contactService.updateStatus(id, status);
  }
}
