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

@Resolver(() => Contact)
export class ContactResolver {
  constructor(private readonly contactService: ContactService) { }

  // Public — লগইন ছাড়াই যে কেউ পাঠাতে পারবে
  @Mutation(() => ContactResponse)
  sendContactMessage(
    @Args("input") input: SendContactInput,
    @Context() context: any,
    @CurrentUser() user: { _id?: unknown } | null,
  ): Promise<ContactResponse> {
    const req = context.req;

    const ip =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      "127.0.0.1";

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
