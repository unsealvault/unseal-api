import { Field, Int, ObjectType } from "@nestjs/graphql";

// প্রোফাইল পেজের সংখ্যা। ড্যাশবোর্ডের Total / Locked / Unsealed-এর সাথে হুবহু মেলে।
@ObjectType()
export class LetterStats {
  // ইউজারের ভল্টের মোট চিঠি
  @Field(() => Int)
  total!: number;

  // এখনো লক করা (deliverAt ভবিষ্যতে)
  @Field(() => Int)
  locked!: number;

  // ডেলিভারির সময় পার হয়ে যাওয়া (আনসিল হয়েছে)
  @Field(() => Int)
  unsealed!: number;
}
