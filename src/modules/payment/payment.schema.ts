import { Field, InputType, ObjectType } from '@nestjs/graphql';

@InputType()
export class CreateCheckoutInput {
  @Field()
  email!: string;

  @Field()
  name!: string;

  @Field()
  productId!: string;
}

@ObjectType()
export class CheckoutResponse {
  @Field()
  checkout_url!: string;
}