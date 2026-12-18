/**
 * Where the online store reads its stock from: `inventory_policy.mode`, one to five, as the database defines it
 * (migration 0051 and the check constraint on the column).
 *
 * One list for every screen that offers the choice. The storefront editor and the governance screen each had their own
 * subset of the same column, so a mode chosen on one screen could not be seen or changed on the other: 5 was missing
 * from the office screen and 2 and 3 were missing from the storefront one.
 */
export type InventoryMode = 1 | 2 | 3 | 4 | 5;

export type InventoryModeOption = {
  mode: InventoryMode;
  label: string;
  /** What the mode actually does, in the words the person choosing it needs. */
  note: string;
  /** How many locations the mode makes the office pick: none, any number, or exactly one. */
  locations: 'none' | 'some' | 'one';
};

export const INVENTORY_MODES: InventoryModeOption[] = [
  {
    mode: 1, label: 'المخزن الرئيسي فقط', locations: 'none',
    note: 'المتجر يبيع من المخزن الرئيسي وحده. مخزون الفروع لا يظهر في المتجر ولا يُخصم منه.',
  },
  {
    mode: 2, label: 'مواقع محددة', locations: 'some',
    note: 'المتجر يبيع من المواقع التي تختارها بالاسم، والطلب يُحجز ويُخصم من الموقع الذي يحتوي القطعة.',
  },
  {
    mode: 3, label: 'كل المواقع', locations: 'none',
    note: 'المتجر يبيع من كل المواقع النشطة معًا: الفروع والمخزن الرئيسي وموقع المتجر.',
  },
  {
    mode: 4, label: 'موقع واحد مخصص للمتجر', locations: 'one',
    note: 'المتجر يبيع من موقع واحد تختاره (موقع المتجر الإلكتروني عادةً)، ولا يمس مخزون الفروع ولا المخزن.',
  },
  {
    mode: 5, label: 'كل الفروع مجتمعًا', locations: 'none',
    note: 'المتجر يبيع من مخزون كل الفروع معًا، والطلب يُحجز ويُخصم من مخزون الفرع الذي يحتوي القطعة. المخزن الرئيسي وموقع المتجر لا يدخلان في الحساب.',
  },
];

/** The saved mode as its full description, or null when the row carries something this list does not know. */
export const inventoryMode = (mode: unknown): InventoryModeOption | null =>
  INVENTORY_MODES.find((option) => option.mode === Number(mode)) || null;
