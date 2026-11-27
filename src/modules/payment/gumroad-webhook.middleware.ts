import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PaymentService } from './payment.service';

@Injectable()
export class GumroadWebhookMiddleware implements NestMiddleware {
  constructor(private readonly paymentService: PaymentService) {}

  async use(req: Request, res: Response, next: NextFunction) {
    if (req.method === 'POST') {
      try {
        const result = await this.paymentService.processGumroadPing(req.body);
        return res.status(200).json(result);
      } catch (error: unknown) {
        const status =
          typeof error === 'object' &&
          error !== null &&
          'status' in error &&
          typeof error.status === 'number'
            ? error.status
            : 400;
        const message =
          typeof error === 'object' && error !== null && 'message' in error
            ? String(error.message)
            : 'Bad Request';
        return res.status(status).json({ message });
      }
    }
    next();
  }
}