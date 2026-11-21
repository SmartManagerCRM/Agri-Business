import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getLang } from "@/lib/i18n/server";
import { DICTS, dirOf } from "@/lib/i18n";
import { I18nProvider } from "@/components/I18nProvider";

export const metadata: Metadata = { title: { default: "SmartManager Agri-Business", template: "%s · SmartManager" }, description: "Business management platform for agricultural trading, cold storage and distribution." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1b4a25" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang} dir={dirOf(lang)}>
      <body className="min-h-screen antialiased">
        <I18nProvider lang={lang} dict={DICTS[lang]}>{children}</I18nProvider>
      </body>
    </html>
  );
}
