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

const outfit = localFont({
  src: "./fonts/outfit-latin.woff2",
  variable: "--font-outfit",
  weight: "400 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MindHerbs AI Video Generator",
  description:
    "Create animated video clips and illustrated stories in seconds with AI-directed scenes, natural Gemini voiceover, and optional styled subtitles.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${inter.variable} ${outfit.variable} dark h-full antialiased`}
    >
      <body className="min-h-full bg-[#131314] font-sans text-[#E3E3E3] selection:bg-[#4285F4]/30 selection:text-white flex flex-col">
        {children}
      </body>
    </html>
  );
}
