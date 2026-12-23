import type { Metadata, Viewport } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Twiggy Genie — Find your next meal with Genie",
    template: "%s | Twiggy Genie",
  },
  description:
    "Discover food that fits your taste, budget, and dietary preferences — all in one conversation across six Indian cities.",
  applicationName: "Twiggy Genie",
};

export const viewport: Viewport = {
  themeColor: "#2563EB",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full flex flex-col bg-[#F5F9FF] text-[#0F172A] font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
