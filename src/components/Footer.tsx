"use client";

import { APP_NAME } from "@/lib/types";

export function Footer() {
  return (
    <footer className="relative z-10 mt-auto w-full border-t border-white/[0.08] bg-[#0b0c13]/55 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-1.5 px-4 py-4 text-center text-xs text-[#9AA0A6] sm:flex-row sm:px-6 sm:text-left">
        <p>© 2026 {APP_NAME}. All Rights Reserved.</p>
        <p>
          Designed &amp; Developed by{" "}
          <a
            href="https://sahas-abhishek.vercel.app"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#C4C7C5] underline decoration-white/20 underline-offset-4 transition-colors hover:text-white hover:decoration-[#4285F4]"
          >
            Sahas Abhishek
          </a>
        </p>
      </div>
    </footer>
  );
}
