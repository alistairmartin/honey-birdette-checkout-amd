// Constants for the lingerie set parent sync. Shared by the admin page (which
// prints them) and the server-side sync, so they live outside the .server file.

export const PARENT_PRODUCT_TYPE = "Lingerie Set";
export const SET_ITEMS_NAMESPACE = "custom";
export const SET_ITEMS_KEY = "set_product_items";
export const PARENT_REF_NAMESPACE = "custom";
export const PARENT_REF_KEY = "lingerie_set_parent";

// Only children of these product types get the parent reference written.
export const ELIGIBLE_CHILD_TYPES = new Set([
  "Bodysuit",
  "Bra",
  "Brief",
  "Bustier",
  "Chemise",
  "Dress",
  "Pants",
  "Robe",
  "Skirt",
  "Suspender",
  "Thong",
  "Top",
]);

// Parent sets are stored on the child in this order. Ranked by handle suffix,
// most specific first ("lian-complete-lingerie-set" also ends with
// "lingerie-set", so "complete-lingerie-set" has to be tested first). Anything
// that matches nothing here sorts last, keeping its existing relative order.
export const PARENT_HANDLE_ORDER = [
  "complete-lingerie-set",
  "3-piece-lingerie-set",
  "2-piece-lingerie-set",
  "lingerie-set",
];
