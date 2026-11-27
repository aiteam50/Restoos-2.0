import './globals.css';
import type { Metadata } from 'next';
import { getConfig } from '@/lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const c = getConfig();
  return { title: `${c.restaurant.name} · RestroOS` };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
