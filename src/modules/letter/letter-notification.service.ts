import { Injectable, Logger } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { hostname } from "os";
import { randomUUID } from "crypto";

import { Letter, LetterDocument } from "./letter.schema";
import {
  LetterNotification,
  LetterNotificationDocument,
} from "./letter-notification.schema";
import { MailService, MailSendResult } from "../mail/mail.service";

// ==================================================
// TUNABLES
// ==================================================
const MAX_ATTEMPTS = 8; // এর পর চূড়ান্ত "failed"
const BACKOFF_BASE_MS = 2 * 60 * 1000; // ২, ৪, ৮, ১৬ ... মিনিট
const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000; // সর্বোচ্চ ৬ ঘণ্টা
const LEASE_MS = 5 * 60 * 1000; // worker মরে গেলে ৫ মিনিট পর অন্য worker তুলে নেবে
const SEND_TIMEOUT_MS = 30 * 1000; // একটা ইমেইলের সর্বোচ্চ সময়
const SEND_PACING_MS = 550; // Resend-এর ডিফল্ট ~২ req/s সীমার নিচে থাকতে
const MAX_PER_TICK = 50;
const RELEASE_BATCH_SIZE = 200;
const MAX_RELEASE_BATCHES = 10;
const LAST_ERROR_MAX_LEN = 500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isDuplicateKeyError = (e: any): boolean =>
  e?.code === 11000 ||
  (Array.isArray(e?.writeErrors) &&
    e.writeErrors.length > 0 &&
    e.writeErrors.every((w: any) => (w?.code ?? w?.err?.code) === 11000));

export function backoffMs(attempts: number): number {
  const exp = Math.min(
    BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1),
    BACKOFF_MAX_MS,
  );
  const jitter = 0.8 + Math.random() * 0.4; // ±২০%, যাতে সব retry একসাথে না আসে
  return Math.round(exp * jitter);
}

export interface DispatchStats {
  sent: number;
  retried: number;
  failed: number;
}

@Injectable()
export class LetterNotificationService {
  private readonly logger = new Logger(LetterNotificationService.name);
  // লগে কোন instance claim করেছিল তা বোঝার জন্য (সঠিকতার জন্য নয়; সঠিকতা আসে attempts fencing থেকে)
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

  constructor(
    @InjectModel(Letter.name)
    private readonly letterModel: Model<LetterDocument>,

    @InjectModel(LetterNotification.name)
    private readonly outboxModel: Model<LetterNotificationDocument>,

    private readonly mail: MailService,
  ) {}

  // ==================================================
  // STEP 1: RELEASE
  // ==================================================
  // সময় পার হওয়া চিঠিকে "delivered" (= আনসিল হয়েছে) করা, ইমেইলের সাফল্য ছাড়াই।
  // তাই ভুল ঠিকানার public চিঠিও Public Vault-এ আসে; ইমেইল আলাদা outbox-এ চলে।
  //
  // ক্রম গুরুত্বপূর্ণ: আগে outbox রো (idempotent upsert), তারপর চিঠির status।
  // মাঝে crash করলে পরের tick আবার একই কাজ করে; কোনো চিঠি outbox ছাড়া "delivered" হয় না।
  async releaseDueLetters(): Promise<number> {
    let released = 0;

    for (let i = 0; i < MAX_RELEASE_BATCHES; i++) {
      const now = new Date();

      const due = await this.letterModel
        .find({ status: "sealed", deliverAt: { $lte: now } })
        .select("_id recipientEmail createdAt")
        .sort({ deliverAt: 1 })
        .limit(RELEASE_BATCH_SIZE)
        .lean()
        .exec();

      if (due.length === 0) break;

      try {
        await this.outboxModel.bulkWrite(
          due.map((l: any) => ({
            updateOne: {
              filter: { letterId: l._id },
              update: {
                $setOnInsert: {
                  letterId: l._id,
                  recipientEmail: l.recipientEmail,
                  letterCreatedAt: l.createdAt ?? now,
                  status: "pending",
                  attempts: 0,
                  nextAttemptAt: now,
                  idempotencyKey: randomUUID(),
                },
              },
              upsert: true,
            },
          })),
          { ordered: false },
        );
      } catch (e) {
        // অন্য instance একই সময়ে একই রো বানালে E11000 আসে; রো আছে মানেই লক্ষ্য পূরণ
        if (!isDuplicateKeyError(e)) throw e;
      }

      await this.letterModel.updateMany(
        { _id: { $in: due.map((l: any) => l._id) }, status: "sealed" },
        { $set: { status: "delivered" } },
      );

      released += due.length;
      if (due.length < RELEASE_BATCH_SIZE) break;
    }

    return released;
  }

  // ==================================================
  // STEP 2: DISPATCH (atomic claim → send → finalize)
  // ==================================================
  async dispatchPending(deadlineMs: number): Promise<DispatchStats> {
    const stats: DispatchStats = { sent: 0, retried: 0, failed: 0 };

    stats.failed += await this.failExhaustedStaleClaims();

    for (let n = 0; n < MAX_PER_TICK && Date.now() < deadlineMs; n++) {
      const claimed = await this.claimNext();
      if (!claimed) break;

      const outcome = await this.deliver(claimed);
      stats[outcome]++;

      await sleep(SEND_PACING_MS);
    }

    return stats;
  }

  // findOneAndUpdate একটা atomic অপারেশন: একাধিক instance/overlap হলেও একটা রো শুধু একজনই পায়।
  private async claimNext(): Promise<LetterNotificationDocument | null> {
    const now = new Date();

    return this.outboxModel.findOneAndUpdate(
      {
        attempts: { $lt: MAX_ATTEMPTS },
        $or: [
          { status: "pending", nextAttemptAt: { $lte: now } },
          // আগের worker মরে গেছে/আটকে গেছে: লিজ শেষ, তাই আবার তোলা যাবে
          { status: "sending", lockedUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          status: "sending",
          lockedUntil: new Date(now.getTime() + LEASE_MS),
          lockedBy: this.workerId,
          lastAttemptAt: now,
        },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1 }, new: true },
    );
  }

  // লিজ শেষ কিন্তু attempts ইতিমধ্যে max: claim-এর ফিল্টারে আর আসে না, তাই এখানে "failed" করা হয়
  private async failExhaustedStaleClaims(): Promise<number> {
    const res = await this.outboxModel.updateMany(
      {
        status: "sending",
        lockedUntil: { $lte: new Date() },
        attempts: { $gte: MAX_ATTEMPTS },
      },
      {
        $set: {
          status: "failed",
          lastError:
            "Gave up: lease expired after max attempts (worker crashed or timed out)",
        },
        $unset: { lockedUntil: "", lockedBy: "" },
      },
    );
    if (res.modifiedCount > 0) {
      this.logger.error(
        `${res.modifiedCount} notification(s) marked failed after lease expiry at max attempts`,
      );
    }
    return res.modifiedCount;
  }

  private async deliver(
    n: LetterNotificationDocument,
  ): Promise<keyof DispatchStats> {
    const letterId = n.letterId.toString();
    let result: MailSendResult;

    try {
      result = await this.sendWithTimeout(n);
    } catch (e) {
      result = {
        ok: false,
        permanent: false,
        unknownOutcome: true,
        message: e instanceof Error ? e.message : "unexpected error",
      };
    }

    // fencing: attempts বদলে গেলে (লিজ শেষ হয়ে অন্য worker তুলে নিয়েছে) এই লেখা কিছুই করবে না
    const owned = { _id: n._id, status: "sending" as const, attempts: n.attempts };

    if (result.ok) {
      const res = await this.outboxModel.updateOne(owned, {
        $set: { status: "sent", sentAt: new Date() },
        $unset: { lockedUntil: "", lockedBy: "", lastError: "" },
      });
      if (res.matchedCount === 0) {
        this.logger.warn(
          `Letter ${letterId}: sent, but claim was lost before finalize (another worker took over; idempotency key prevents a duplicate email)`,
        );
      } else {
        this.logger.log(
          `Letter ${letterId}: notification sent (attempt ${n.attempts})`,
        );
      }
      return "sent";
    }

    const exhausted = n.attempts >= MAX_ATTEMPTS;
    const terminal = result.permanent || exhausted;
    const lastError = result.message.slice(0, LAST_ERROR_MAX_LEN);

    const $set: Record<string, unknown> = terminal
      ? { status: "failed", lastError }
      : {
          status: "pending",
          nextAttemptAt: new Date(Date.now() + backoffMs(n.attempts)),
          lastError,
        };

    // ফলাফল নিশ্চিত ব্যর্থ হলে পরের চেষ্টায় নতুন key; অনিশ্চিত হলে একই key (duplicate ঠেকাতে)
    if (!result.unknownOutcome) $set.idempotencyKey = randomUUID();

    const res = await this.outboxModel.updateOne(owned, {
      $set,
      $unset: { lockedUntil: "", lockedBy: "" },
    });

    if (res.matchedCount === 0) {
      this.logger.warn(`Letter ${letterId}: claim was lost before failure was recorded`);
    }

    if (terminal) {
      this.logger.error(
        `Letter ${letterId}: notification FAILED permanently after ${n.attempts} attempt(s) (${result.permanent ? "permanent error" : "max attempts"}): ${lastError}`,
      );
      return "failed";
    }

    this.logger.warn(
      `Letter ${letterId}: attempt ${n.attempts}/${MAX_ATTEMPTS} failed, will retry: ${lastError}`,
    );
    return "retried";
  }

  private async sendWithTimeout(
    n: LetterNotificationDocument,
  ): Promise<MailSendResult> {
    let timer: NodeJS.Timeout | undefined;

    const timeout = new Promise<MailSendResult>((resolve) => {
      timer = setTimeout(
        () =>
          resolve({
            ok: false,
            permanent: false,
            unknownOutcome: true,
            message: `Send timed out after ${SEND_TIMEOUT_MS}ms`,
          }),
        SEND_TIMEOUT_MS,
      );
    });

    try {
      return await Promise.race([
        this.mail.sendUnsealNotification(
          n.recipientEmail,
          n.letterId.toString(),
          n.letterCreatedAt,
          n.idempotencyKey,
        ),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
