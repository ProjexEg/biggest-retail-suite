// Rendered per request so the CSP nonce from the middleware reaches its scripts. The page body itself is a
// client component, and a route segment config is ignored inside one, so the export lives here.
export const dynamic = 'force-dynamic';
import Page from './wishlist-client';
export default function Wrapper() { return <Page />; }
