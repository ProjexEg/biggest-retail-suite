'use client';
// The page body is a client component. Per-request rendering lives in the layout beside it, because a route segment
// config is ignored inside a client component.
import Page from './wishlist-client';
export default function Wrapper() { return <Page />; }
