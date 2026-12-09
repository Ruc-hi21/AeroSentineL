import type { Metadata } from 'next';
import DemoRedirect from './DemoRedirect';

// Keep the redirect interstitial out of search engine indexes
export const metadata: Metadata = {
  title: 'Opening the live demo | AeroSentinel',
  robots: { index: false },
};

/** /demo route entry point rendering the client-side console redirect interstitial. */
export default function DemoPage() {
  return <DemoRedirect />;
}
