import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";

import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";

import { Letter, LetterDocument } from "./letter.schema";
import { CreateLetterInput, LetterType } from "./dto/letter.input";
import { User } from "../user/user.schema";
import { EnvelopeCryptoService } from "../crypto/envelope-crypto.service";
import { LetterAuditService } from "./letter-audit.service";
import { PaymentService } from "../payment/payment.service";
import {
  FREE_MAX_MS,
  FREE_YEARS,
  ONE_DAY_MS,
  isPaidDelivery,
} from "../payment/payment.constants";
import { normalizeEmail } from "../../common/utils";

// ==================================================
// PRICING CONFIGURATION
// ==================================================
// ২ বছর পর্যন্ত FREE; তার বেশি হলে প্রতিটি চিঠির জন্য আলাদা পেমেন্ট (payment.constants.ts)।
// ফ্রি চিঠির ডেইলি লিমিটে "ফ্রি" বলতে এই সীমার ভেতরের চিঠি বোঝায়।
// ✅ ডুপ্লিকেট ফিক্স: FREE_MAX_MS আগে এখানে আলাদা করে হিসাব করা ছিল; এখন payment.constants.ts থেকে ইমপোর্ট হয়।
const DAILY_FREE_LIMIT = 10;
// গেস্ট (অ্যাকাউন্টহীন) চিঠির জন্য: একই প্রাপকের ঠিকানায় ২৪ ঘণ্টায় সর্বোচ্চ এতগুলো।
// IP/captcha পার করেও কেউ যেন একজনের inbox ভরে দিতে না পারে।
const GUEST_MAX_PER_RECIPIENT_PER_DAY = 3;

@Injectable()
export class LetterService {
  constructor(
    @InjectModel(Letter.name)
    private readonly letterModel: Model<LetterDocument>,

    @InjectModel(User.name)
    private readonly userModel: Model<User>,

    private readonly crypto: EnvelopeCryptoService,
    private readonly audit: LetterAuditService,
    private readonly payments: PaymentService,
  ) {}

  private readonly logger = new Logger(LetterService.name);

  // ==================================================
  // ENCRYPTION HELPERS
  // ==================================================

  // ডিক্রিপ্ট করা লেখা শুধু ডেলিভারি তারিখ পার হওয়ার পর পাওয়া যায়
  private isReleased(doc: { deliverAt: Date }): boolean {
    return new Date(doc.deliverAt).getTime() <= Date.now();
  }

  // server-mode চিঠির জন্য plaintext; পুরনো (client-mode) চিঠি, অথবা এখনো সময় না হলে null
  private tryOpen(doc: any): string | null {
    if (!doc.keyProvider || !doc.wrappedDek) return null;
    if (!this.isReleased(doc)) return null;

    try {
      return this.crypto.open(
        {
          ciphertext: doc.encryptedContent,
          wrappedDek: doc.wrappedDek,
          keyProvider: doc.keyProvider,
          keyVersion: doc.keyVersion,
        },
        doc._id.toString(),
      );
    } catch (error) {
      // চিঠির লেখা বা key কখনো log হয় না, শুধু letter id আর কারণ
      this.logger.error(
        `Could not decrypt letter ${doc._id} (provider=${doc.keyProvider}, version=${doc.keyVersion}): ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      return null;
    }
  }

  // GraphQL-এ যা যাবে: wrappedDek/key তথ্য কখনো নয়; server-mode চিঠির ciphertext-ও নয়।
  // ⚠️ আনসিল (deliverAt) হওয়ার আগে চিঠির কোনো কনটেন্টই ক্লায়েন্টে যায় না — owner/recipient যে-ই হোক:
  //   • লেখা (content) ও ciphertext: পুরনো client-mode চিঠির key হলো recipientEmail (ভিউয়ারের জানা),
  //     তাই ciphertext পেলেই ব্রাউজারে আগেভাগে খুলে ফেলা যেত — এখন সময়ের আগে null।
  //   • মিডিয়া (images/audio/videos/files): আগে লকড অবস্থায়ও URL চলে যেত — এখন ফাঁকা অ্যারে।
  // সব রিটার্ন পাথ (myLetters, getMyLetterById, sealLetter, publicLetters) এই একটি ফাংশন দিয়ে যায়।
  private toView(doc: any, content: string | null): any {
    const o = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    const isServerMode = !!o.keyProvider;
    const released = this.isReleased(o);

    delete o.wrappedDek;
    delete o.keyProvider;
    delete o.keyVersion;

    return {
      ...o,
      userId: o.userId?.toString(),
      encryptionMode: isServerMode ? "server" : "client",
      encryptedContent: isServerMode || !released ? null : o.encryptedContent,
      content: released ? content : null,
      images: released ? (o.images ?? []) : [],
      audio: released ? (o.audio ?? []) : [],
      videos: released ? (o.videos ?? []) : [],
      files: released ? (o.files ?? []) : [],
    };
  }

  private async emailOfUser(userId: string): Promise<string | undefined> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new UnauthorizedException("Invalid authentication.");
    }
    const user = await this.userModel
      .findById(userId)
      .select("email")
      .lean();
    return user?.email ? normalizeEmail(user.email) : undefined; // ✅ normalizeEmail কমন হেল্পার
  }

  // ==================================================
  // CREATE / SEAL LETTER
  // ==================================================

  async sealLetter(
    input: CreateLetterInput,
    clientIp: string,
    authUserId?: string,
  ): Promise<Letter> {

    // 1. Validate delivery date
    if (
      !input.deliverAt ||
      Number.isNaN(new Date(input.deliverAt).getTime())
    ) {
      throw new BadRequestException(
        "Invalid delivery date.",
      );
    }

    const deliverAt = new Date(input.deliverAt);
    const now = Date.now();

    if (deliverAt.getTime() <= now) {
      throw new BadRequestException(
        "Delivery date must be in the future.",
      );
    }

    // 2. ২ বছরের বেশি হলে এই চিঠির জন্য পেমেন্ট লাগবে (গেস্ট ও লগইন — দুজনের জন্যই একই নিয়ম)
    const isPaidLetter = isPaidDelivery(deliverAt, now);

    if (authUserId && !Types.ObjectId.isValid(authUserId)) {
      throw new UnauthorizedException("Invalid authentication.");
    }

    if (isPaidLetter && !input.paymentToken) {
      throw new ForbiddenException(
        `Payment is required to schedule a letter beyond ${FREE_YEARS} years.`,
      );
    }

    // 3. Free letter daily limit (পেইড চিঠিতে প্রযোজ্য নয়)
    if (!isPaidLetter) {
      const oneDayAgo = new Date(Date.now() - ONE_DAY_MS);

      const count = await this.letterModel.countDocuments({
        ipAddress: clientIp,
        createdAt: { $gte: oneDayAgo },
        deliverAt: {
          $lte: new Date(Date.now() + FREE_MAX_MS),
        },
      });

      if (count >= DAILY_FREE_LIMIT) {
        throw new BadRequestException(
          `Daily limit reached (${DAILY_FREE_LIMIT}/${DAILY_FREE_LIMIT} free letters for today).`,
        );
      }
    }

    // 3b. গেস্ট: প্রাপক-ভিত্তিক সীমা (পেমেন্ট "খরচ" হওয়ার আগেই, যাতে টাকা আটকে না যায়)
    if (!authUserId) {
      const toRecipient = await this.letterModel.countDocuments({
        recipientEmail: normalizeEmail(input.recipientEmail),
        userId: null, // গেস্ট চিঠি (userId নেই)
        createdAt: { $gte: new Date(Date.now() - ONE_DAY_MS) },
      });

      if (toRecipient >= GUEST_MAX_PER_RECIPIENT_PER_DAY) {
        throw new BadRequestException(
          "Too many letters have been scheduled for this recipient today. Please try again tomorrow, or sign in.",
        );
      }
    }

    // 4. পেইড চিঠি: পেমেন্ট যাচাই করে atomic ভাবে এই চিঠির জন্য "খরচ" করা।
    // চিঠির _id আগেই ঠিক করা হয়, যাতে পেমেন্ট রেকর্ডে letterId বসে যায়।
    const _id = new Types.ObjectId();
    let claimedPaymentId: string | undefined;

    if (isPaidLetter) {
      const claimed = await this.payments.claimPaymentForLetter(
        input.paymentToken as string,
        deliverAt,
        _id,
      );
      claimedPaymentId = claimed.transactionId;
    }

    // 5. Encrypt + save letter
    // Authenticated user ID comes only from JWT (guest হলে undefined)।
    // Never trust client-provided userId or paymentId.
    // চিঠির লেখা সার্ভারে এনক্রিপ্ট হয়: প্রতি চিঠির নিজস্ব DEK, DEK master key দিয়ে wrap।
    // plaintext কখনো DB-তে যায় না।

    const {
      content,
      userId: _clientUserId,
      paymentToken: _paymentToken,
      ...rest
    } = input;

    let created: LetterDocument;
    try {
      const sealed = this.crypto.seal(content, _id.toString());

      created = await this.letterModel.create({
        ...rest,
        _id,
        encryptedContent: sealed.ciphertext,
        wrappedDek: sealed.wrappedDek,
        keyProvider: sealed.keyProvider,
        keyVersion: sealed.keyVersion,
        deliverAt,
        ipAddress: clientIp,
        recipientEmail: normalizeEmail(input.recipientEmail), // ✅ normalizeEmail কমন হেল্পার
        userId: authUserId ? new Types.ObjectId(authUserId) : undefined,
        paymentId: claimedPaymentId,
        status: "sealed",
      });

      await this.audit.record({
        letterIds: [created._id],
        action: "seal",
        actorUserId: authUserId,
        ip: clientIp,
        keyVersion: sealed.keyVersion,
      });
    } catch (error) {
      // সেভ ব্যর্থ হলে পেমেন্ট আবার ব্যবহারযোগ্য করা হয়, ইউজারের টাকা নষ্ট হয় না
      if (claimedPaymentId) {
        await this.payments
          .releasePaymentClaim(claimedPaymentId)
          .catch((e) =>
            this.logger.error(
              `Could not release payment ${claimedPaymentId}: ${e instanceof Error ? e.message : e}`,
            ),
          );
      }
      throw error;
    }

    return this.toView(created, null);
  }


  // ==================================================
  // GET PUBLIC LETTERS
  // ==================================================
  // Public Vault: শুধু ডেলিভারি হয়ে যাওয়া public চিঠি। server-mode চিঠির লেখা এখানে সার্ভারেই ডিক্রিপ্ট হয়।
  async getPublicLetters(): Promise<LetterType[]> {
    const letters = await this.letterModel
      .find({
        visibility: "public",
        status: "delivered",
      })
      .select("+wrappedDek")
      .sort({ createdAt: -1 })
      .limit(200)
      .exec();

    return letters.map((letter) =>
      this.toView(letter, this.tryOpen(letter)),
    );
  }

  // ==================================================
  // GET MY LETTERS
  // ==================================================

  async getMyLetters(
    userId: string,
    clientIp?: string,
  ): Promise<Letter[]> {
    const userEmail = await this.emailOfUser(userId);

    const query: any = {
      $or: [
        { userId: new Types.ObjectId(userId) },
      ],
    };

    if (userEmail) {
      query.$or.push({
        recipientEmail: userEmail,
      });
    }

    const letters = await this.letterModel
      .find(query)
      .select("+wrappedDek")
      .sort({ createdAt: -1 })
      .exec();

    const views: Letter[] = [];
    const decryptedIds: Types.ObjectId[] = [];
    let keyVersion: string | undefined;

    for (const letter of letters) {
      const content = this.tryOpen(letter);
      if (content !== null) {
        decryptedIds.push(letter._id);
        keyVersion = letter.keyVersion;
      }
      views.push(this.toView(letter, content));
    }

    await this.audit.record({
      letterIds: decryptedIds,
      action: "decrypt",
      actorUserId: userId,
      ip: clientIp,
      keyVersion,
    });

    return views;
  }

  // ==================================================
  // GET MY LETTER STATS (শুধু গণনা — কোনো চিঠি ডিক্রিপ্ট বা audit হয় না)
  // ==================================================
  // getMyLetters-এর মতোই একই "আমার চিঠি" ফিল্টার, যাতে ড্যাশবোর্ডের সংখ্যার সাথে মেলে।

  async getMyLetterStats(
    userId: string,
  ): Promise<{ total: number; locked: number; unsealed: number }> {
    const userEmail = await this.emailOfUser(userId);

    const mine: any = {
      $or: [{ userId: new Types.ObjectId(userId) }],
    };
    if (userEmail) {
      mine.$or.push({ recipientEmail: userEmail });
    }

    const [total, locked] = await Promise.all([
      this.letterModel.countDocuments(mine),
      this.letterModel.countDocuments({
        ...mine,
        deliverAt: { $gt: new Date() },
      }),
    ]);

    return { total, locked, unsealed: total - locked };
  }

  // ==================================================
  // FIND LETTER BY ID (owner বা recipient, লগইন করা)
  // ==================================================

  async findById(
    _id: string,
    viewerUserId: string,
    clientIp?: string,
  ): Promise<LetterType> {
    if (!Types.ObjectId.isValid(_id)) {
      throw new NotFoundException(
        "Invalid Letter ID format",
      );
    }

    const result = await this.letterModel
      .findById(_id)
      .select("+wrappedDek")
      .exec();

    // অনুমতি না থাকলেও "not found" বলা হয়, যাতে চিঠির অস্তিত্ব ফাঁস না হয়
    const notFound = new NotFoundException(
      "Letter not found in the vault",
    );

    if (!result) throw notFound;

    const viewerEmail = await this.emailOfUser(viewerUserId);
    const isOwner =
      !!result.userId && result.userId.toString() === viewerUserId;
    const isRecipient =
      !!viewerEmail && result.recipientEmail === viewerEmail;

    if (!isOwner && !isRecipient) throw notFound;

    const content = this.tryOpen(result);

    if (content !== null) {
      await this.audit.record({
        letterIds: [result._id],
        action: "decrypt",
        actorUserId: viewerUserId,
        ip: clientIp,
        keyVersion: result.keyVersion,
      });
    }

    return this.toView(result, content);
  }

  // ==================================================
  // PROCESS DUE LETTERS
  // ==================================================

  async processDueLetters(): Promise<number> {
    const now = new Date();

    const result = await this.letterModel.updateMany(
      {
        status: "sealed",
        deliverAt: { $lte: now },
      },
      {
        $set: { status: "delivered" },
      },
    );

    return result.modifiedCount;
  }

  // ==================================================
  // GET DUE LETTERS
  // ==================================================

  async getDueLetters(): Promise<LetterDocument[]> {
    const now = new Date();

    return this.letterModel
      .find({
        status: "sealed",
        deliverAt: { $lte: now },
      })
      .exec();
  }

  // ==================================================
  // MARK AS DELIVERED
  // ==================================================

  async markAsDelivered(id: string): Promise<void> {
    await this.letterModel
      .findByIdAndUpdate(id, {
        status: "delivered",
      })
      .exec();
  }
}
