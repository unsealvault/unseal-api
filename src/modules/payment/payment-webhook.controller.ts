import * as common from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { PaymentService } from './payment.service';

// Paddle-এর server থেকে আসে, signature যাচাই হয় — IP throttle থেকে বাদ
@SkipThrottle()
@common.Controller('webhooks')
export class PaymentWebhookController {
  constructor(private readonly paymentService: PaymentService) {}

  // Paddle Dashboard → Developer Tools → Notifications → destination URL:
  //   https://<api-domain>/webhooks/paddle
  @common.Post('paddle')
  @common.HttpCode(200)
  async paddle(
    @common.Req() req: common.RawBodyRequest<Request>,
    @common.Headers('paddle-signature') signature?: string,
  ) {
    const rawBody = req.rawBody;
    if (!rawBody || !this.paymentService.verifyWebhookSignature(rawBody, signature)) {
      throw new common.UnauthorizedException('Invalid signature');
    }

    let event: any;
    try {
      // যে bytes-এ signature হয়েছে ঠিক সেটাই parse করা হচ্ছে
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new common.BadRequestException('Invalid JSON');
    }

    // ভুল হলে (যেমন DB down) exception → 500 → Paddle নিজে retry করবে
    return this.paymentService.handleWebhookEvent(event);
  }
}
