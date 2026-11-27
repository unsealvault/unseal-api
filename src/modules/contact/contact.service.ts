import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import { MailService } from "../mail/mail.service";
import {
  ContactListInput,
  ContactListResponse,
  ContactResponse,
  SendContactInput,
} from "./dto/contact.input";
import { Contact, ContactDocument, ContactStatus } from "./contact.schema";

const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_PER_IP_PER_HOUR = 5;
const MAX_PER_EMAIL_PER_HOUR = 3;

@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);

  constructor(
    @InjectModel(Contact.name)
    private readonly contactModel: Model<ContactDocument>,
    private readonly mailService: MailService,
  ) {}

  // ==================================================
  // PUBLIC: মেসেজ পাঠানো
  // ==================================================
  async sendMessage(
    input: SendContactInput,
    meta: { ip: string; userAgent?: string; userId?: string },
  ): Promise<ContactResponse> {
    // 1) Honeypot — বট হলে চুপচাপ সফল দেখাও, কিছু সেভ করো না
    if (input.website) {
      this.logger.warn(`Honeypot triggered from ${meta.ip}`);
      return { success: true, message: "Your message has been received." };
    }

    
    // 2) Rate limit (spam ঠেকাতে)
    const since = new Date(Date.now() - ONE_HOUR_MS);
    const email = input.email.toLowerCase();

    const [ipCount, emailCount] = await Promise.all([
      this.contactModel.countDocuments({ ipAddress: meta.ip, createdAt: { $gte: since } }),
      this.contactModel.countDocuments({ email, createdAt: { $gte: since } }),
    ]);

    if (ipCount >= MAX_PER_IP_PER_HOUR || emailCount >= MAX_PER_EMAIL_PER_HOUR) {
      throw new HttpException(
        "Too many messages. Please try again in an hour.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 3) ডাটাবেসে সেভ
    const doc = await this.contactModel.create({
      name: input.name,
      email,
      topic: input.topic,
      orderId: input.orderId || undefined,
      message: input.message,
      ipAddress: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300),
      userId:
        meta.userId && Types.ObjectId.isValid(meta.userId)
          ? new Types.ObjectId(meta.userId)
          : undefined,
    });

    const ticketId = this.toTicketId(doc._id);

    // 4) ইমেইল — ফেইল করলেও মেসেজ ডাটাবেসে আছে, তাই ইউজারকে error দেখাবো না
    const [notifyResult] = await Promise.allSettled([
      this.mailService.sendContactNotification({
        ticketId,
        name: doc.name,
        email: doc.email,
        topic: doc.topic,
        orderId: doc.orderId,
        message: doc.message,
        createdAt: (doc as any).createdAt ?? new Date(),
      }),
      this.mailService.sendContactAutoReply({
        ticketId,
        name: doc.name,
        email: doc.email,
        topic: doc.topic,
      }),
    ]);

    if (notifyResult.status === "fulfilled" && notifyResult.value) {
      await this.contactModel.updateOne({ _id: doc._id }, { notified: true });
    }

    return {
      success: true,
      message: "Dispatch logged. We'll reply within 24–48 hours.",
      ticketId,
    };
  }

  // ==================================================
  // ADMIN: লিস্ট দেখা
  // ==================================================
  async findAll(input: ContactListInput): Promise<ContactListResponse> {
    const page = input.page ?? 1;
    const limit = input.limit ?? 20;
    const filter = input.status ? { status: input.status } : {};

    const [items, total] = await Promise.all([
      this.contactModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.contactModel.countDocuments(filter),
    ]);

    return {
      items: items as unknown as Contact[],
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  // ==================================================
  // ADMIN: স্ট্যাটাস আপডেট
  // ==================================================
  async updateStatus(id: string, status: ContactStatus): Promise<Contact> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException("Message not found");
    }
    const updated = await this.contactModel
      .findByIdAndUpdate(id, { status }, { new: true })
      .lean();
    if (!updated) throw new NotFoundException("Message not found");
    return updated as unknown as Contact;
  }

  assertAdmin(user?: { role?: string } | null) {
    if (!user || user.role !== "ADMIN") {
      throw new ForbiddenException("Admin access required");
    }
  }

  private toTicketId(id: Types.ObjectId | string): string {
    return `UNS-${String(id).slice(-8).toUpperCase()}`;
  }
}
