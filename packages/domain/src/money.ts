export const toMinor = (amount: number) => Math.round((amount + Number.EPSILON) * 100);
export const fromMinor = (minor: number) => minor / 100;
export const formatEGP = (minor: number, locale = 'ar-EG') => new Intl.NumberFormat(locale, {style:'currency',currency:'EGP',maximumFractionDigits:2}).format(fromMinor(minor));
