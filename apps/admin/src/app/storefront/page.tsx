'use client';

import { StorefrontSettingsPanel } from '@/components/storefront-settings-panel';

// The storefront settings screen. The console mounts the panel directly with the profile it already holds; opened on its
// own, the panel reads the session itself. A page module can only export a default, which is why the panel lives beside
// it in components/.
export default function StorefrontSettingsPage() {
  return <StorefrontSettingsPanel />;
}
