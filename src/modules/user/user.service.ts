import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types, UpdateQuery } from "mongoose";
import * as bcrypt from "bcrypt";
import { randomBytes } from "crypto";
import { User, USER_ROLE } from "./user.schema"; 
import { STATUS } from "./user.constant";
import { DeleteAccountInput } from "./dto/delete-account.input";
import { Letter } from "../letter/letter.schema";
import { LetterNotification } from "../letter/letter-notification.schema";
import { UpdateProfileInput } from "./dto/update-profile.input";
import { UpdatePreferencesInput } from "./dto/update-preferences.input";
import { normalizeEmail } from "../../common/utils";

const PREFERENCE_KEYS = [
  "defaultPublicAnonymous",
  "reminderOneMonth",
  "reminderOneWeek",
] as const;

@Injectable()
export class UserService {
  [x: string]: any;
  constructor(
    @InjectModel(User.name) private userModel: Model<User>,
    @InjectModel(Letter.name) private letterModel: Model<Letter>,
    @InjectModel(LetterNotification.name)
    private notificationModel: Model<LetterNotification>,
  ) { }



// Get me function
 async findUserById(userId: string) {

    const user = await this.userModel.findOne({
      _id: new Types.ObjectId(userId),
    });

    // console.log("userId: findUserById from user service", userId);

    return user;
  }

  // ==================================================
  // UPDATE PROFILE (name, penName, bio, backupEmail)
  // ==================================================
  // শুধু JWT-র userId-র নিজের প্রোফাইল বদলায়। email / role / status / password এখান থেকে বদলানো যায় না।
  async updateProfile(userId: string, input: UpdateProfileInput): Promise<User> {
    const user = await this.userModel.findOne({
      _id: new Types.ObjectId(userId),
      isDeleted: false,
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    const $set: Record<string, string> = {};
    const $unset: Record<string, 1> = {};

    if (typeof input.name === "string") {
      $set.name = input.name;
    }

    // ফাঁকা স্ট্রিং = ফিল্ডটা মুছে ফেলা; null/undefined = কিছু বদলাবে না
    const optionalFields = {
      penName: input.penName,
      bio: input.bio,
      backupEmail:
        typeof input.backupEmail === "string"
          ? normalizeEmail(input.backupEmail)
          : input.backupEmail,
    };

    for (const [field, value] of Object.entries(optionalFields)) {
      if (typeof value !== "string") continue;
      if (value === "") {
        $unset[field] = 1;
      } else {
        $set[field] = value;
      }
    }

    if ($set.backupEmail && $set.backupEmail === user.email) {
      throw new BadRequestException(
        "Backup email must be different from your primary email",
      );
    }

    const update: UpdateQuery<User> = {};
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;

    // কিছুই বদলানোর নেই
    if (!Object.keys(update).length) {
      return user;
    }

    const updated = await this.userModel.findOneAndUpdate(
      { _id: user._id, isDeleted: false },
      update,
      { new: true, runValidators: true },
    );

    if (!updated) {
      throw new NotFoundException("User not found");
    }

    return updated;
  }

  // ==================================================
  // UPDATE PREFERENCES
  // ==================================================
  async updatePreferences(
    userId: string,
    input: UpdatePreferencesInput,
  ): Promise<User> {
    const $set: Record<string, boolean> = {};

    for (const key of PREFERENCE_KEYS) {
      if (typeof input[key] === "boolean") {
        $set[`preferences.${key}`] = input[key] as boolean;
      }
    }

    const filter = { _id: new Types.ObjectId(userId), isDeleted: false };

    const result = Object.keys($set).length
      ? await this.userModel.findOneAndUpdate(
          filter,
          { $set },
          { new: true, runValidators: true },
        )
      : await this.userModel.findOne(filter);

    if (!result) {
      throw new NotFoundException("User not found");
    }

    return result;
  }

  // ==================================================
  // DELETE ACCOUNT (soft-delete + anonymize)
  // ==================================================
  // কী মোছা হয়:  ইউজারের সিল করা সব চিঠি (যেগুলো এখনো ডেলিভারি হয়নি সেগুলোও) + তাদের pending notification।
  // কী থাকে:     পেমেন্ট রেকর্ড (হিসাব/ট্যাক্সের জন্য) — তবে ইউজার ডকুমেন্ট বেনামি হয়ে যায়।
  // ইউজার ডকুমেন্ট hard-delete না করে বেনামি করা হয়: email বদলে যায় (unique index ফাঁকা হয়,
  // তাই একই ইমেইলে আবার রেজিস্ট্রেশন করা যায়), নাম/বায়ো/ছবি মুছে যায়, পাসওয়ার্ড অচল, session বাতিল।
  // ক্রম গুরুত্বপূর্ণ: আগে চিঠি মোছা (বারবার চালালেও নিরাপদ), শেষে ইউজার বেনামি —
  // মাঝপথে ব্যর্থ হলেও ইউজার আবার চেষ্টা করতে পারে।
  async deleteAccount(userId: string, input: DeleteAccountInput): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException("User not found");
    }

    const user = await this.userModel.findOne({
      _id: new Types.ObjectId(userId),
      isDeleted: false,
    });
    if (!user) {
      throw new NotFoundException("User not found");
    }

    // ভুল পাসওয়ার্ডে 401 নয়, 400 — 401 হলে ফ্রন্টএন্ড সেটাকে "session শেষ" ভেবে refresh চালাত
    const isPasswordValid = await bcrypt.compare(input.password, user.password);
    if (!isPasswordValid) {
      throw new BadRequestException("Password is incorrect");
    }

    if (user.role === USER_ROLE.ADMIN) {
      throw new BadRequestException(
        "Admin accounts can't be deleted from here. Please contact the site owner.",
      );
    }

    // ১) ইউজারের নিজের সিল করা চিঠি + outbox
    const letterIds = (
      await this.letterModel.find({ userId: user._id }).select("_id").lean()
    ).map((l) => l._id);

    if (letterIds.length) {
      await this.notificationModel.deleteMany({ letterId: { $in: letterIds } });
      await this.letterModel.deleteMany({ _id: { $in: letterIds } });
    }

    // ২) ইউজার ডকুমেন্ট বেনামি + session বাতিল (tokenVersion +1)
    await this.userModel.updateOne(
      { _id: user._id, isDeleted: false },
      {
        $set: {
          isDeleted: true,
          deletedAt: new Date(),
          email: `deleted-${user._id.toString()}@deleted.invalid`,
          password: await bcrypt.hash(randomBytes(32).toString("hex"), 10), // কেউ জানে না এমন পাসওয়ার্ড
          isEmailVerified: false,
        },
        $unset: {
          name: 1,
          profilePhoto: 1,
          penName: 1,
          bio: 1,
          backupEmail: 1,
          emailVerificationTokenHash: 1,
          emailVerificationExpires: 1,
          emailVerificationSentAt: 1,
          passwordResetTokenHash: 1,
          passwordResetExpires: 1,
          passwordResetSentAt: 1,
        },
        $inc: { tokenVersion: 1 },
      },
    );
  }

  // ==================================================
  // ADMIN: USERS LIST + SUSPEND / UNSUSPEND
  // ==================================================
  async listUsers(search?: string, limit = 50): Promise<User[]> {
    const filter: Record<string, any> = { isDeleted: false };

    const q = search?.trim().slice(0, 100);
    if (q) {
      // ইউজারের ইনপুট regex-এ বসানোর আগে escape (ReDoS / regex injection ঠেকাতে)
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ email: rx }, { name: rx }];
    }

    return this.userModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .exec();
  }

  // suspend হলে: login/refresh/API — সব সাথে সাথে বন্ধ (JwtStrategy + refreshTokens + login-এ status চেক আছে)।
  // tokenVersion-ও বাড়ে, তাই পরে unsuspend করলেও suspend-এর আগের পুরনো token ফিরে আসে না।
  async setSuspended(
    adminId: string,
    targetId: string,
    suspended: boolean,
  ): Promise<User> {
    if (!Types.ObjectId.isValid(targetId)) {
      throw new NotFoundException("User not found");
    }
    if (targetId === adminId) {
      throw new BadRequestException("You can't suspend your own account");
    }

    const target = await this.userModel.findOne({
      _id: new Types.ObjectId(targetId),
      isDeleted: false,
    });
    if (!target) {
      throw new NotFoundException("User not found");
    }
    if (target.role === USER_ROLE.ADMIN) {
      throw new BadRequestException("Admin accounts can't be suspended");
    }

    const update: UpdateQuery<User> = {
      $set: { status: suspended ? STATUS.Suspended : STATUS.Active },
    };
    if (suspended) update.$inc = { tokenVersion: 1 };

    const updated = await this.userModel.findOneAndUpdate(
      { _id: target._id, isDeleted: false },
      update,
      { new: true },
    );
    if (!updated) {
      throw new NotFoundException("User not found");
    }
    return updated;
  }

}
