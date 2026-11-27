
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";

import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";

import { Letter, LetterDocument } from "./letter.schema";
import { CreateLetterInput, LetterType } from "./dto/letter.input";
import { User } from "../user/user.schema";

// ==================================================
// PRICING CONFIGURATION
// ==================================================

// ৩ বছরের কম = FREE
// ঠিক ৩ বছর বা তার বেশি = PAID
const FREE_MAX_MS = 3 * 365.25 * 24 * 60 * 60 * 1000;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_FREE_LIMIT = 10;

@Injectable()
export class LetterService {
  constructor(
    @InjectModel(Letter.name)
    private readonly letterModel: Model<LetterDocument>,

    @InjectModel(User.name)
    private readonly userModel: Model<User>,
  ) {}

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

    // 2. Check pricing eligibility
    // Less than 3 years = FREE
    // 3 years or more = PAID

    const isPaidLetter =
      deliverAt.getTime() >= now + FREE_MAX_MS;

    // 3. Check Vault Pass
    let hasActiveSeal = false;

    if (authUserId) {
      if (!Types.ObjectId.isValid(authUserId)) {
        throw new UnauthorizedException(
          "Invalid authentication.",
        );
      }

      const owner = await this.userModel
        .findById(authUserId)
        .select("hasActiveSeal")
        .lean();

      hasActiveSeal = !!owner?.hasActiveSeal;
    }

    // 4. Paid letter requires active Vault Pass
    if (isPaidLetter && !hasActiveSeal) {
      if (!authUserId) {
        throw new UnauthorizedException(
          "Please log in to schedule a letter for 3 years or more.",
        );
      }

      throw new ForbiddenException(
        "Vault Pass required to schedule a letter for 3 years or more.",
      );
    }

    // 5. Free letter daily limit
    // Maximum 3 free letters per IP in 24 hours.
    // Active Vault Pass users bypass this limit.

    if (!hasActiveSeal) {
      const oneDayAgo = new Date(
        Date.now() - ONE_DAY_MS,
      );

      const count = await this.letterModel.countDocuments({
        ipAddress: clientIp,
        createdAt: { $gte: oneDayAgo },
        deliverAt: {
          $lt: new Date(Date.now() + FREE_MAX_MS),
        },
      });

      if (count >= DAILY_FREE_LIMIT) {
        throw new BadRequestException(
          "Daily limit reached 3/3 free letters for today.",
        );
      }
    }

    // 6. Save letter
    // Authenticated user ID comes only from JWT.
    // Never trust client-provided userId.

    return this.letterModel.create({
      ...input,
      deliverAt,
      ipAddress: clientIp,
      recipientEmail: input.recipientEmail.toLowerCase().trim(),
      userId: authUserId
        ? new Types.ObjectId(authUserId)
        : undefined,
      status: "sealed",
    });
  }


  // ==================================================
  // GET PUBLIC LETTERS
  // ==================================================
  async getPublicLetters(): Promise<LetterType[]> {
    const letters = await this.letterModel
      .find({
        visibility: "public",
        status: "delivered",
      })
      .sort({ createdAt: -1 })
      .exec();

    return letters.map((letter) => ({
      ...letter.toObject(),
      userId: letter.userId?.toString(),
    }));
  }
  

  // ==================================================
  // GET MY LETTERS
  // ==================================================

  async getMyLetters(
    userId: string,
    userEmail?: string,
  ): Promise<Letter[]> {
    const query: any = {
      $or: [
        { userId: new Types.ObjectId(userId) },
      ],
    };

    if (userEmail) {
      query.$or.push({
        recipientEmail: userEmail.toLowerCase().trim(),
      });
    }

    return this.letterModel
      .find(query)
      .sort({ createdAt: -1 })
      .exec();
  }

  // ==================================================
  // FIND LETTER BY ID
  // ==================================================

  async findById(_id: string): Promise<LetterType> {
    if (!Types.ObjectId.isValid(_id)) {
      throw new NotFoundException(
        "Invalid Letter ID format",
      );
    }

    const result = await this.letterModel
      .findById(_id)
      .exec();

    if (!result) {
      throw new NotFoundException(
        "Letter not found in the vault",
      );
    }

    return {
      ...result.toObject(),
      userId: result.userId?.toString(),
    } as LetterType;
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
