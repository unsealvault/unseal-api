import { Injectable, Logger } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import {
  LetterAuditAction,
  LetterAuditLog,
  LetterAuditLogDocument,
} from "./letter-audit.schema";

@Injectable()
export class LetterAuditService {
  private readonly logger = new Logger(LetterAuditService.name);

  constructor(
    @InjectModel(LetterAuditLog.name)
    private readonly auditModel: Model<LetterAuditLogDocument>,
  ) {}

  // audit লিখতে ব্যর্থ হলে চিঠি পড়া আটকানো হয় না, কিন্তু error log হয় যাতে ধরা পড়ে।
  async record(entry: {
    letterIds: Array<string | Types.ObjectId>;
    action: LetterAuditAction;
    actorUserId?: string;
    ip?: string;
    keyVersion?: string;
  }): Promise<void> {
    if (entry.letterIds.length === 0) return;

    try {
      await this.auditModel.create({
        letterIds: entry.letterIds.map((id) => new Types.ObjectId(String(id))),
        action: entry.action,
        actorUserId:
          entry.actorUserId && Types.ObjectId.isValid(entry.actorUserId)
            ? new Types.ObjectId(entry.actorUserId)
            : undefined,
        ip: entry.ip,
        keyVersion: entry.keyVersion,
      });
    } catch (error) {
      this.logger.error(
        `Failed to write audit log (${entry.action})`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
