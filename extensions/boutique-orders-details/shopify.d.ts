import '@shopify/ui-extensions';

//@ts-ignore
declare module './src/BoutiqueOrdersDetails.jsx' {
  const shopify: import('@shopify/ui-extensions/admin.customer-details.action.render').Api;
  const globalThis: { shopify: typeof shopify };
}
