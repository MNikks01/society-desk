import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Society Desk", template: "%s · Society Desk" },
  description: "Housing society complaints from WhatsApp, classified, assigned to vendors and tracked against SLAs.",
};

const nav = "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">
        <header className="border-b border-zinc-200 dark:border-zinc-800">
          <nav className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-4 text-sm">
            <Link href="/" className="font-semibold">
              Society Desk
            </Link>
            <Link href="/" className={nav}>
              Dashboard
            </Link>
            <Link href="/tickets" className={nav}>
              Tickets
            </Link>
            <Link href="/vendors" className={nav}>
              Vendors
            </Link>
            <Link href="/residents" className={nav}>
              Society and residents
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
