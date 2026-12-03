import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import config from 'src/config';
import { normalizeEmail, sha256Hex } from '../../common/utils';
import { User } from '../user/user.schema';
import { Letter, LetterDocument } from '../letter/letter.schema';
import {
  CHECKOUT_LIMIT_PER_HOUR,
  MAX_PAID_YEARS,
  MIN_PAID_YEARS,
  PADDLE_API_URLS,
  coversDelivery,
  getLetterPriceCents,
} from './payment.constants';
import { PaymentTransaction, PaymentTransactionDocument } from './payment.schema';

// Paddle webhook timestamp সর্বোচ্চ কতক্ষণ পুরনো হতে পারবে (replay attack ঠেকাতে)
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

// ---- পেমেন্ট মেথড হেল্পার (payment history-র "Payment Method" কলামের জন্য) ----
const cleanStr = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 64) : undefined;

const humanize = (value: string): string =>
  value
    .split(/[_-]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

const CARD_BRANDS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  american_express: 'Amex',
  jcb: 'JCB',
  union_pay: 'UnionPay',
};

// "Visa •••• 4242" / "PayPal" / "Apple Pay"; অজানা হলে null (UI-তে "—" দেখায়)
function formatPaymentMethod(
  type?: string | null,
  brand?: string | null,
  last4?: string | null,
): string | null {
  if (!type || type === 'unknown') return null;
  if (type === 'card') {
    const name =
      brand && brand !== 'unknown' ? (CARD_BRANDS[brand] ?? humanize(brand)) : 'Card';
    return last4 ? `${name} •••• ${last4}` : name;
  }
  if (type === 'paypal') return 'PayPal';
  return humanize(type);
}

interface PaddleEvent {
  event_id: string;
  event_type: string;
  data: any;
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(PaymentTransaction.name)
    private readonly txModel: Model<PaymentTransactionDocument>,
    @InjectModel(Letter.name)
    private readonly letterModel: Model<LetterDocument>,
    // ✅ ডুপ্লিকেট ফিক্স: এখানে আগে ConfigService ইনজেক্ট করা ছিল; এখন বাকি অ্যাপের মতো src/config ব্যবহার হয়
  ) { }

  // ==================================================
  // TOKEN HELPERS — টোকেন কখনো DB-তে যায় না, শুধু hash
  // ==================================================
  private hashToken(token: string): string {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) {
      throw new BadRequestException('Invalid payment. Please try again.');
    }
    return sha256Hex(token); // ✅ কমন sha256 হেল্পার (auth.service-এও একই)
  }

  // ==================================================
  // CHECKOUT — প্রতিটি পেইড চিঠির জন্য সার্ভারে Paddle transaction তৈরি।
  // লগইন লাগে না; লগইন থাকলে userId যুক্ত হয়।
  // ==================================================
  async createCheckout(years: number, userId?: string, ipAddress?: string) {
    if (
      !Number.isInteger(years) ||
      years < MIN_PAID_YEARS ||
      years > MAX_PAID_YEARS
    ) {
      throw new BadRequestException(
        `Years must be between ${MIN_PAID_YEARS} and ${MAX_PAID_YEARS}.`,
      );
    }

    // পাবলিক endpoint: একই IP থেকে অসংখ্য Paddle transaction বানানো ঠেকানো
    if (ipAddress) {
      const recent = await this.txModel.countDocuments({
        ipAddress,
        createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
      });
      if (recent >= CHECKOUT_LIMIT_PER_HOUR) {
        throw new HttpException(
          'Too many checkout attempts. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // লগইন করা ইউজার থাকলে (JWT থেকে) পেমেন্ট তার সাথে যুক্ত হয়
    let ownerId: Types.ObjectId | undefined;
    if (userId && Types.ObjectId.isValid(userId)) {
      const user = await this.userModel
        .findById(userId)
        .select('_id isDeleted')
        .lean();
      if (user && !user.isDeleted) ownerId = user._id as Types.ObjectId;
    }

    const productId = this.requireConfig('paddle_product_id');
    const amount = getLetterPriceCents(years);

    // দাম সার্ভারে নির্ধারিত (non-catalog price)
    const body = {
      collection_mode: 'automatic',
      items: [
        {
          quantity: 1,
          price: {
            description: `Unseal — schedule one letter up to ${years} years ahead`,
            name: `Letter delivery (${years} years)`,
            product_id: productId,
            unit_price: { amount: String(amount), currency_code: 'USD' },
            quantity: { minimum: 1, maximum: 1 },
          },
        },
      ],
      custom_data: {
        kind: 'letter',
        years,
        ...(ownerId ? { userId: String(ownerId) } : {}),
      },
    };

    const json = await this.paddleRequest('/transactions', body);
    const transactionId: string | undefined = json?.data?.id;
    if (!transactionId) {
      this.logger.error('Paddle transaction response had no id');
      throw new InternalServerErrorException('Could not start checkout.');
    }

    const paymentToken = randomBytes(32).toString('base64url');
    await this.txModel.create({
      transactionId,
      tokenHash: this.hashToken(paymentToken),
      userId: ownerId,
      years,
      ipAddress,
      status: 'pending',
    });

    return {
      transactionId,
      paymentToken,
      checkout_url: json?.data?.checkout?.url ?? null,
    };
  }

  // ==================================================
  // STATUS — ক্লায়েন্ট পেমেন্টের পর webhook confirm হওয়া পর্যন্ত এটি poll করে
  // ==================================================
  async getPaymentStatus(token: string) {
    const tokenHash = this.hashToken(token);
    const load = () =>
      this.txModel
        .findOne({ tokenHash })
        .select('status years consumed transactionId')
        .lean();

    let tx = await load();
    if (!tx) throw new BadRequestException('Payment not found.');

    // webhook না পৌঁছালে/দেরি হলেও যেন ইউজার আটকে না থাকে: pending থাকলে Paddle API-তে সরাসরি দেখে নেওয়া
    if (tx.status === 'pending' && tx.transactionId) {
      if (await this.reconcilePendingTransaction(tx.transactionId)) {
        tx = (await load()) ?? tx;
      }
    }
    return { status: tx.status, years: tx.years, consumed: !!tx.consumed };
  }

  // ==================================================
  // RECONCILE — webhook-এর ব্যাকআপ। Paddle API (server-to-server, API key সহ) যা বলে সেটাই সত্য;
  // webhook-এর মতো একই (idempotent) কোড চলে, তাই দুটো একসাথে এলেও সমস্যা নেই।
  // ==================================================
  private readonly reconcileAt = new Map<string, number>();

  private async reconcilePendingTransaction(transactionId: string): Promise<boolean> {
    // client প্রতি ২ সেকেন্ডে poll করে; Paddle API-তে অযথা চাপ এড়াতে প্রতি txn-এ ৩ সেকেন্ডে একবার
    const now = Date.now();
    if (now - (this.reconcileAt.get(transactionId) ?? 0) < 3000) return false;
    if (this.reconcileAt.size > 500) this.reconcileAt.clear();
    this.reconcileAt.set(transactionId, now);

    try {
      const json = await this.paddleGet(
        `/transactions/${encodeURIComponent(transactionId)}`,
      );
      const data = json?.data;
      if (data?.id !== transactionId || data?.status !== 'completed') return false;

      await this.onTransactionCompleted({
        event_id: 'reconcile',
        event_type: 'transaction.completed',
        data,
      });
      this.logger.log(`Reconciled pending payment via Paddle API: ${transactionId}`);
      return true;
    } catch (err) {
      this.logger.warn(
        `Reconcile failed for ${transactionId}: ${err instanceof Error ? err.message : err}`,
      );
      return false;
    }
  }

  // ==================================================
  // PAYMENT HISTORY — লগইন করা ইউজারের নিজের পেমেন্টের তালিকা (ড্যাশবোর্ডের জন্য)
  // pending (অসম্পূর্ণ checkout) দেখানো হয় না; গেস্ট পেমেন্ট কোনো অ্যাকাউন্টে যুক্ত নয়।
  // ==================================================
  async getMyPayments(userId: string) {
    if (!Types.ObjectId.isValid(userId)) return [];
    const ownerId = new Types.ObjectId(userId);

    const user = await this.userModel
      .findById(ownerId)
      .select('email isEmailVerified isDeleted')
      .lean();
    if (!user || user.isDeleted) return [];

    // নিজের অ্যাকাউন্টে যুক্ত পেমেন্ট + গেস্ট হিসেবে করা পেমেন্ট, যার ক্রেতার ইমেইল এই
    // অ্যাকাউন্টের (ভেরিফায়েড) ইমেইলের সাথে মেলে। ভেরিফাই না থাকলে ইমেইল-মিলানো হয় না।
    const email =
      user.isEmailVerified && user.email
        ? normalizeEmail(user.email)
        : null;

    // ⚠️ গেস্ট পেমেন্টে userId ফিল্ডটা missing নয়, `null` হিসেবে সেভ হয় (schema-তে default: null),
    // তাই আগের `{ $exists: false }` কখনো মিলত না। `userId: null` দুটো কেসই (null/missing) ধরে।
    const ownership = email
      ? {
        $or: [
          { userId: ownerId },
          { userId: null, payerEmail: email },
        ],
      }
      : { userId: ownerId };

    const rows = await this.txModel
      .find({
        ...ownership,
        status: { $in: ['completed', 'refunded', 'chargeback'] },
      })
      .select(
        'transactionId status years amount currency consumed letterId userId completedAt refundedAt invoiceNumber paymentMethodType cardBrand cardLast4',
      )
      .sort({ completedAt: -1, createdAt: -1 })
      .limit(100)
      .lean();

    // যে পেমেন্টে চিঠি সিল হয়েছে, সেই চিঠির প্রাপক ও ডেলিভারি তারিখ যোগ করা
    const letterIds = rows
      .map((r) => r.letterId)
      .filter((id): id is Types.ObjectId => Boolean(id));
    const letters = letterIds.length
      ? await this.letterModel
        .find({ _id: { $in: letterIds } })
        .select('recipientEmail deliverAt')
        .lean()
      : [];
    const letterMap = new Map(letters.map((l: any) => [String(l._id), l]));

    return rows.map((r) => {
      const letter: any = r.letterId ? letterMap.get(String(r.letterId)) : null;
      // amount null/'' হলে Number() 0 দিত ($0.00 দেখাত); তাই আগে null চেক
      const amount =
        r.amount !== undefined && r.amount !== null && r.amount !== ''
          ? Number(r.amount)
          : NaN;
      return {
        _id: String(r._id),
        transactionId: r.transactionId,
        invoiceNumber: r.invoiceNumber ?? null,
        paymentMethod: formatPaymentMethod(
          r.paymentMethodType,
          r.cardBrand,
          r.cardLast4,
        ),
        status: r.status,
        years: r.years,
        amountCents: Number.isFinite(amount) ? amount : null,
        currency: r.currency ?? null,
        consumed: !!r.consumed,
        letterId: r.letterId ? String(r.letterId) : null,
        recipientEmail: letter?.recipientEmail ?? null,
        deliverAt: letter?.deliverAt ?? null,
        paidAt: r.completedAt ?? null,
        refundedAt: r.refundedAt ?? null,
        paidAsGuest: !r.userId,
      }; 
    });
  }

  // ==================================================
  // ADMIN: সব পেমেন্টের তালিকা (role চেক resolver-এ)
  // ==================================================
  async listTransactions(status?: string, limit = 50) {
    const filter = status ? { status } : {};
    const rows = await this.txModel
      .find(filter)
      .select('-tokenHash -ipAddress -paddleCustomerId')
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(Math.floor(limit) || 50, 1), 200))
      .lean();

    return rows.map((r: any) => {
      const cents = r.amount !== undefined ? Number(r.amount) : NaN;
      return {
        ...r,
        _id: String(r._id),
        userId: r.userId ? String(r.userId) : null,
        letterId: r.letterId ? String(r.letterId) : null,
        amount: r.amount ?? null,
        amountUsd: Number.isFinite(cents) ? cents / 100 : null,
        consumed: !!r.consumed,
      };
    });
  }

  // ==================================================
  // CLAIM — চিঠি সিল করার সময় LetterService এটি ডাকে।
  // একটি পেমেন্ট শুধু একটি চিঠির জন্য; atomic update-এ দুবার ব্যবহার ঠেকানো হয়।
  // ==================================================
  async claimPaymentForLetter(
    token: string,
    deliverAt: Date,
    letterId: Types.ObjectId,
  ): Promise<{ transactionId: string; years: number }> {
    const tx = await this.txModel
      .findOne({ tokenHash: this.hashToken(token) })
      .lean();

    if (!tx) {
      throw new BadRequestException('Invalid payment. Please try again.');
    }
    if (tx.status === 'pending') {
      throw new BadRequestException(
        'Your payment is still being confirmed. Please wait a few seconds and try again.',
      );
    }
    if (tx.status !== 'completed') {
      throw new BadRequestException(
        'This payment was refunded and can no longer be used.',
      );
    }
    if (tx.consumed) {
      throw new BadRequestException(
        'This payment has already been used for another letter.',
      );
    }
    if (!coversDelivery(tx.years, deliverAt)) {
      throw new BadRequestException(
        `This payment covers delivery up to ${tx.years} years ahead. Please pay for a longer period.`,
      );
    }

    // atomic: দুটি একসাথে আসা রিকোয়েস্টের মধ্যে শুধু একটিই জিতবে
    const claimed = await this.txModel.findOneAndUpdate(
      { _id: tx._id, status: 'completed', consumed: false },
      { $set: { consumed: true, consumedAt: new Date(), letterId } },
      { new: true },
    );
    if (!claimed || !claimed.transactionId) {
      throw new BadRequestException(
        'This payment has already been used for another letter.',
      );
    }

    return { transactionId: claimed.transactionId, years: claimed.years };
  }

  // চিঠি সেভ ব্যর্থ হলে পেমেন্ট আবার ব্যবহারযোগ্য করা (ইউজারের টাকা যেন নষ্ট না হয়)
  async releasePaymentClaim(transactionId: string) {
    await this.txModel.updateOne(
      { transactionId },
      {
        $set: { consumed: false },
        $unset: { consumedAt: '', letterId: '' },
      },
    );
  }

  // ✅ ডুপ্লিকেট ফিক্স: paddleRequest ও paddleGet দুটোতেই `PADDLE_ENV → API base URL` বের করার
  // একই ৫ লাইন লেখা ছিল। এখন এক জায়গায় (config.paddle_env আগেই sandbox/production-এ normalize করা)।
  private paddleBaseUrl(): string {
    return PADDLE_API_URLS[config.paddle_env];
  }

  private async paddleRequest(path: string, body: unknown) {
    const apiKey = this.requireConfig('paddle_api_key');

    const res = await fetch(`${this.paddleBaseUrl()}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Paddle-Version': '1',
      },
      body: JSON.stringify(body),
    });

    const json: any = await res.json().catch(() => null);
    if (!res.ok) {
      // Paddle-এর error detail শুধু লগে যায়, ক্লায়েন্টে নয়
      this.logger.error(
        `Paddle ${path} failed (${res.status}): ${JSON.stringify(json?.error ?? json)}`,
      );
      throw new InternalServerErrorException('Could not start checkout.');
    }
    return json;
  }

  // Paddle API GET (timeout সহ)। webhook ধীর করে না দেওয়ার জন্য ছোট timeout।
  private async paddleGet(path: string, timeoutMs = 5000) {
    const apiKey = this.requireConfig('paddle_api_key');

    const res = await fetch(`${this.paddleBaseUrl()}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Paddle-Version': '1',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`Paddle GET ${path} failed (${res.status})`);
    }
    return json;
  }

  // ক্রেতার ইমেইল (গেস্ট পেমেন্টকে পরে অ্যাকাউন্টের সাথে মেলানোর জন্য)। ব্যর্থ হলে পেমেন্ট আটকায় না।
  private async fetchCustomerEmail(
    customerId?: string,
  ): Promise<string | undefined> {
    if (!customerId) return undefined;
    try {
      const json = await this.paddleGet(
        `/customers/${encodeURIComponent(customerId)}`,
      );
      const email = json?.data?.email;
      return typeof email === 'string' && email.trim()
        ? normalizeEmail(email)
        : undefined;
    } catch (err) {
      this.logger.warn(
        `Could not fetch Paddle customer email (${customerId}): ${err instanceof Error ? err.message : err}`,
      );
      return undefined;
    }
  }

  private requireConfig(key: 'paddle_api_key' | 'paddle_product_id'): string {
    const value = config[key];
    if (!value) {
      this.logger.error(`${key.toUpperCase()} is not configured`);
      throw new InternalServerErrorException('Payments are not configured.');
    }
    return value;
  }

  // ==================================================
  // WEBHOOK — signature verify + event dispatch
  // ==================================================
  verifyWebhookSignature(rawBody: Buffer, header?: string): boolean {
    const secret = config.paddle_webhook_secret;
    if (!secret || !header || !rawBody) return false;

    // header: "ts=1671552777;h1=<hex>" (secret rotation-এর সময় h1 একাধিক থাকতে পারে)
    let ts = '';
    const signatures: string[] = [];
    for (const part of header.split(';')) {
      const i = part.indexOf('=');
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k === 'ts') ts = v;
      else if (k === 'h1') signatures.push(v);
    }
    if (!ts || signatures.length === 0) return false;

    const ageSeconds = Math.abs(Date.now() / 1000 - Number(ts));
    if (!Number.isFinite(ageSeconds) || ageSeconds > WEBHOOK_TOLERANCE_SECONDS) {
      return false;
    }

    const expected = createHmac('sha256', secret)
      .update(Buffer.concat([Buffer.from(`${ts}:`), rawBody]))
      .digest();

    return signatures.some((sig) => {
      const given = Buffer.from(sig, 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
  }

  async handleWebhookEvent(event: PaddleEvent) {
    switch (event.event_type) {
      case 'transaction.completed':
        return this.onTransactionCompleted(event);
      case 'adjustment.created':
      case 'adjustment.updated':
        return this.onAdjustment(event);
      default:
        return { status: 'ignored' };
    }
  }

  private async onTransactionCompleted(event: PaddleEvent) {
    const data = event.data;
    const transactionId: string | undefined = data?.id;
    if (!transactionId) {
      this.logger.warn('transaction.completed without transaction id');
      return { status: 'ignored' };
    }

    const totals = data?.details?.totals;
    const payerEmail = await this.fetchCustomerEmail(data?.customer_id);

    // সফল (captured) payment attempt থেকে পেমেন্ট মেথড; ব্যর্থ চেষ্টাও payments[]-এ আগে থাকতে পারে।
    // এগুলো শুধু দেখানোর তথ্য — না পেলে পেমেন্ট আটকায় না।
    const attempts: any[] = Array.isArray(data?.payments) ? data.payments : [];
    const paidAttempt =
      attempts.find((p) => p?.status === 'captured') ?? attempts[attempts.length - 1];
    // Paddle transaction entity-তে type kebab-case (apple-pay) আসে; snake_case-এ নামিয়ে রাখা হয়
    const methodType = cleanStr(paidAttempt?.method_details?.type)?.replace(/-/g, '_');
    const card = paidAttempt?.method_details?.card;
    const cardBrand = cleanStr(card?.type);
    const cardLast4 =
      typeof card?.last4 === 'string' && /^\d{4}$/.test(card.last4) ? card.last4 : undefined;
    const invoiceNumber = cleanStr(data?.invoice_number);

    // শুধু আমাদের সার্ভারে তৈরি (pending) transaction-ই completed হয়।
    // years/user আসে আমাদের DB-র রেকর্ড থেকে, webhook payload থেকে নয়।
    const tx = await this.txModel.findOneAndUpdate(
      { transactionId, status: 'pending' },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          amount: totals?.total ?? totals?.grand_total,
          currency: data?.currency_code,
          paddleCustomerId: data?.customer_id,
          ...(payerEmail ? { payerEmail } : {}),
          ...(invoiceNumber ? { invoiceNumber } : {}),
          ...(methodType ? { paymentMethodType: methodType } : {}),
          ...(cardBrand ? { cardBrand } : {}),
          ...(cardLast4 ? { cardLast4 } : {}),
        },
      },
      { new: true },
    );

    if (!tx) {
      const existing = await this.txModel
        .findOne({ transactionId })
        .select('_id')
        .lean();
      if (existing) {
        // duplicate webhook (বা refund আগে প্রসেস হয়েছে) — idempotent, কিছু করার নেই
        return { status: 'success' };
      }
      // আমাদের সার্ভারে তৈরি না হওয়া transaction (যেমন dashboard থেকে)
      this.logger.warn(`transaction.completed with no matching record: ${transactionId}`);
      return { status: 'ignored' };
    }

    const customYears = Number(data?.custom_data?.years);
    if (customYears !== tx.years) {
      this.logger.warn(
        `transaction ${transactionId}: custom_data.years (${customYears}) != recorded years (${tx.years})`,
      );
    }

    this.logger.log(
      `Letter payment completed: txn=${transactionId} years=${tx.years} user=${tx.userId ?? 'guest'}`,
    );
    return { status: 'success' };
  }

  private async onAdjustment(event: PaddleEvent) {
    const adj = event.data;
    const transactionId: string | undefined = adj?.transaction_id;
    if (!transactionId || adj?.status !== 'approved') return { status: 'ignored' };

    const action: string = adj.action;
    const isFullRefund = action === 'refund' && adj.type === 'full';
    const isChargeback = action === 'chargeback';
    const isReversal = action === 'chargeback_reverse';

    if (!isFullRefund && !isChargeback && !isReversal) {
      // partial refund / credit / chargeback_warning — পেমেন্ট বহাল থাকে
      return { status: 'ignored' };
    }

    const tx = await this.txModel.findOneAndUpdate(
      { transactionId },
      isReversal
        ? { $set: { status: 'completed' }, $unset: { refundedAt: '' } }
        : {
          $set: {
            status: isChargeback ? 'chargeback' : 'refunded',
            refundedAt: new Date(),
          },
        },
      { new: true },
    );

    if (!tx) {
      this.logger.warn(`Adjustment ${action} for unknown transaction: ${transactionId}`);
      return { status: 'ignored' };
    }

    // চিঠি আগেই সিল হয়ে গিয়ে থাকলে তা মুছে যায় না; ম্যানুয়ালি দেখার জন্য লগে থাকে
    if (!isReversal && tx.consumed) {
      this.logger.warn(
        `Payment ${transactionId} ${tx.status} but letter ${tx.letterId} was already sealed — review manually`,
      );
    }
    this.logger.log(`Adjustment ${action} applied: txn=${transactionId}`);
    return { status: isReversal ? 'restored' : 'revoked' };
  }
}
