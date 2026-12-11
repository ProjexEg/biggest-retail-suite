/** The 27 Egyptian governorates, in the order the store shows them in checkout. */
export const EGYPT_GOVERNORATES = [
  'القاهرة', 'الجيزة', 'القليوبية', 'الإسكندرية', 'البحيرة', 'مطروح', 'الدقهلية', 'الغربية', 'كفر الشيخ', 'المنوفية',
  'الشرقية', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء', 'الفيوم', 'بني سويف', 'المنيا',
  'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد',
] as const;

export type EgyptGovernorate = typeof EGYPT_GOVERNORATES[number];

/** Map free text or an English name to the canonical Arabic governorate, or '' when it is not a governorate. */
export function normalizeGovernorate(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const direct = EGYPT_GOVERNORATES.find(item => item === raw);
  if (direct) return direct;
  const aliases: Record<string, EgyptGovernorate> = {
    cairo: 'القاهرة', giza: 'الجيزة', alexandria: 'الإسكندرية', dakahlia: 'الدقهلية', 'red sea': 'البحر الأحمر',
    behira: 'البحيرة', beheira: 'البحيرة', fayoum: 'الفيوم', fayoum_: 'الفيوم', gharbia: 'الغربية', ismailia: 'الإسماعيلية',
    menoufia: 'المنوفية', minya: 'المنيا', qaliubiya: 'القليوبية', 'new valley': 'الوادي الجديد', suez: 'السويس',
    aswan: 'أسوان', assiut: 'أسيوط', 'beni suef': 'بني سويف', 'port said': 'بورسعيد', damietta: 'دمياط', sharqia: 'الشرقية',
    'south sinai': 'جنوب سيناء', 'kafr el-sheikh': 'كفر الشيخ', matrouh: 'مطروح', luxor: 'الأقصر', qena: 'قنا',
    'north sinai': 'شمال سيناء', sohag: 'سوهاج',
  };
  const key = raw.toLowerCase().replace(/^el-|^al-/, '');
  if (aliases[key]) return aliases[key];
  const loose = (text: string) => text.replace(/[أإآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
  return EGYPT_GOVERNORATES.find(item => loose(item) === loose(raw)) || '';
}
