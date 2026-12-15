import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  variable: "--font-jakarta",
  weight: "400 700",
  display: "swap",
});

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  variable: "--font-inter",
  weight: "400 600",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MindHerbs AI Image Generator",
  description:
    "Create ultra-detailed Realistic Photos, Studio Ghibli Anime artwork, and modern Illustrations in seconds with high-accuracy AI prompts and crisp JPG downloads.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${inter.variable} dark h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#131314] font-sans text-[#E3E3E3] selection:bg-[#4285F4]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
