import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types, UpdateQuery } from "mongoose";
import { User } from "./user.schema"; 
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
  constructor(@InjectModel(User.name) private userModel: Model<User>,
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

}
