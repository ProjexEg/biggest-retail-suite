export type StorefrontConfig = {
  brand?: { name?: string; tagline?: string; description?: string; logoUrl?: string; country?: string; currency?: string; aboutTitle?: string; aboutIntro?: string; brandStory?: string; mission?: string; values?: Array<{ title: string; text: string }> };
  homepage?: { announcement?: string; announcementSecondary?: string; heroEyebrow?: string; heroTitle?: string; heroDescription?: string; heroImageUrl?: string; featureImageUrl?: string; featuredTitle?: string; featuredDescription?: string; newArrivalsTitle?: string; newArrivalsDescription?: string; collectionsTitle?: string; collectionsDescription?: string; collectionsPageTitle?: string; collectionsPageIntro?: string; collectionKicker?: string; heroFootPrimary?: string; heroFootSecondary?: string; featureMarkPrimary?: string; featureMarkSecondary?: string; footerTrustLine?: string; trustLine?: string; promiseOneTitle?: string; promiseOneText?: string; promiseTwoTitle?: string; promiseTwoText?: string; promiseThreeTitle?: string; promiseThreeText?: string; featureTitle?: string; featureDescription?: string; newsletterTitle?: string; newsletterDescription?: string };
  contact?: { phone?: string; whatsapp?: string; email?: string; facebookUrl?: string; instagramUrl?: string; tiktokUrl?: string; youtubeUrl?: string; mapsUrl?: string };
  policies?: { shipping?: string; exchange?: string; returns?: string; payment?: string; lastUpdated?: string; pageTitle?: string; pageIntro?: string; trackingTitle?: string; trackingBody?: string; checkoutNote?: string; shippingLine?: string };
  seo?: { siteTitle?: string; description?: string; ogImageUrl?: string; twitterHandle?: string; pages?: Record<string, { title?: string; description?: string }> };
  size_guide?: { unit?: string; note?: string; guideIntro?: string; helpNote?: string; tips?: Array<{ title?: string; text?: string }>; sizes?: string[]; rows?: Array<Record<string, string | number>> };
  theme?: { accent?: string; ink?: string; paper?: string; dark?: string; themeColor?: string };
  marketing?: { metaPixelId?: string; googleSiteVerification?: string };
  navigation?: { links?: Array<{ label: string; href: string }>; footerLinks?: Array<{ label: string; href: string; group?: 'shop'|'service'|'brand' }>; footerGroups?: { shop?: string; service?: string; brand?: string } };
  branches?: { showBranches?: boolean; intro?: string; items?: Array<{ code: string; visible?: boolean; address?: string; phone?: string; whatsappNumber?: string; mapsUrl?: string; imageUrl?: string; openingHours?: Record<string, string> }> };
};
/** The office's return window, as the store last read it. The only fallback in the store, mirroring the setting's own default. */
export const DEFAULT_RETURN_WINDOW_DAYS = 14;
export type StoreBranch = { id: string; code: string; name: string; address?: string; phone?: string; whatsapp_number?: string; maps_url?: string; image_url?: string; opening_hours?: Record<string, string> };
