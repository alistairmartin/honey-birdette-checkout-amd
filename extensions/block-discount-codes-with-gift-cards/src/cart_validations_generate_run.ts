import type {
  CartValidationsGenerateRunInput,
  CartValidationsGenerateRunResult,
  ValidationError,
} from "../generated/api";

export function cartValidationsGenerateRun(input: CartValidationsGenerateRunInput): CartValidationsGenerateRunResult {
  // Block only when a gift card line is itself discounted. A validation function
  // can't tell a discount code from an automatic discount, so checking every
  // line would also block carts where an automatic offer (gift with purchase,
  // multibuy) discounts some other product alongside a gift card.
  const hasDiscountedGiftCard = input.cart.lines.some((line) => {
    const merchandise = line.merchandise;
    if (merchandise.__typename !== "ProductVariant" || !merchandise.product.isGiftCard) {
      return false;
    }
    const subtotal = parseFloat(line.cost.subtotalAmount.amount);
    const total = parseFloat(line.cost.totalAmount.amount);
    return total < subtotal;
  });

  const errors: ValidationError[] = hasDiscountedGiftCard
    ? [{ message: "Discount codes cannot be used when purchasing gift cards.", target: "$.cart" }]
    : [];

  return {
    operations: [{ validationAdd: { errors } }],
  };
};