// src/tasks/delivery.task.ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { LetterNotificationService } from '../letter/letter-notification.service';

// প্রতি মিনিটে: ১) সময় হওয়া চিঠি "delivered" + outbox-এ রো, ২) outbox থেকে ইমেইল পাঠানো (retry/backoff সহ)।
// চিঠির status ইমেইলের সাফল্যের ওপর নির্ভর করে না; ইমেইলের অবস্থা থাকে outbox-এ।
@Injectable()
export class DeliveryTask {
  private readonly logger = new Logger(DeliveryTask.name);
  private running = false; // একই instance-এ আগের tick শেষ না হলে নতুনটা শুরু হবে না

  constructor(private readonly notifications: LetterNotificationService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleCronDeliveries() {
    if (this.running) return;
    this.running = true;

    try {
      const released = await this.notifications.releaseDueLetters();
      // ৫০ সেকেন্ডের মধ্যে যতটা পারে; বাকিটা পরের tick-এ (একাধিক instance হলেও atomic claim নিরাপদ)
      const stats = await this.notifications.dispatchPending(Date.now() + 50_000);

      if (released || stats.sent || stats.retried || stats.failed) {
        this.logger.log(
          `Unseal tick: released=${released} sent=${stats.sent} retried=${stats.retried} failed=${stats.failed}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Delivery tick failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.running = false;
    }
  }
}
