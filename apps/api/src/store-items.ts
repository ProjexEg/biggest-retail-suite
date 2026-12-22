// One reading of the shop for a line in the bag: the same variant price and the same availability the catalogue shows,
// so the checkout and the grid cannot describe the same piece differently. Kept out of the worker so it can be tested
// without booting the routes.

// The shop's number for a size is stock minus the safety the office set, never below zero. apps/admin/src/lib/availability.ts
// carries the same function so the console shows the shop's number instead of a second definition.
export const sellableOnline = (available: unknown, safety: unknown) => Math.max(0, Number(available || 0) - Math.max(0, Number(safety || 0)));

export type ItemImage = (base: string, key: string) => string;

export function storeItemLine(model: any, variant: any, stockByVariant: Map<string, number>, policy: any, base: string, resolveImage: ItemImage) {
  const images = [...(model.model_images || [])].sort((a: any, b: any) => a.sort_order - b.sort_order).map((x: any) => resolveImage(base, String(x.storage_key || ''))).filter(Boolean);
  const priced = (model.variants || []).filter((v: any) => v.active && v.price_minor != null).map((v: any) => Number(v.price_minor));
  const available = sellableOnline(stockByVariant.get(variant.id) || 0, policy?.safety_stock);
  return {
    variantId: variant.id,
    available,
    priceMinor: Number(variant.price_minor),
    product: {
      id: model.id, code: model.code, name: model.name, slug: model.slug, images,
      priceMinor: priced.length ? Math.min(...priced) : Number(model.base_price_minor || 0),
      variants: [{ id: variant.id, sku: variant.sku, size: variant.size, color: variant.color_name, colorCode: variant.color_code, priceMinor: Number(variant.price_minor), available }],
    },
  };
}
