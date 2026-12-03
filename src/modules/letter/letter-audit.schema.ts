import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, Types } from "mongoose";

export type LetterAuditLogDocument = LetterAuditLog & Document;

export type LetterAuditAction = "seal" | "decrypt";

// অ্যাপের ভেতরের audit log: কে কখন কোন চিঠি decrypt করল।
// সীমা: এটা একই DB-তে থাকে, তাই সার্ভার/DB পুরোপুরি হ্যাক হলে বদলানো সম্ভব (KMS-এর আলাদা log-এর সমান নয়)।
// চিঠির লেখা বা key কখনো এখানে লেখা হয় না।
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: "letter_audit_logs" })
export class LetterAuditLog {
  @Prop({ type: [Types.ObjectId], index: true, required: true })
  letterIds!: Types.ObjectId[];

  @Prop({ type: String, enum: ["seal", "decrypt"], required: true })
  action!: LetterAuditAction;

  // কে করল (লগইন করা ইউজার); public vault পড়া logged হয় না
  @Prop({ type: Types.ObjectId, required: false, index: true })
  actorUserId?: Types.ObjectId;

  @Prop({ type: String, required: false })
  ip?: string;

  @Prop({ type: String, required: false })
  keyVersion?: string;

  createdAt!: Date;
}

export const LetterAuditLogSchema = SchemaFactory.createForClass(LetterAuditLog);
LetterAuditLogSchema.index({ createdAt: -1 });
