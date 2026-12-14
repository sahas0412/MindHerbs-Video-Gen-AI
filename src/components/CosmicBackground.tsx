import Image from "next/image";

/**
 * Responsive cosmic nebula background optimized for both desktop widescreen
 * and mobile portrait viewports using Next.js Image optimization (no iOS fixed-bg zoom glitches).
 */
export function CosmicBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-dvh w-full overflow-hidden bg-[#06060b] select-none"
    >
      <Image
        src="/images/galaxy-bg.jpg"
        alt=""
        fill
        priority
        quality={90}
        sizes="100vw"
        className="scale-[1.03] object-cover object-[54%_46%] sm:object-center"
      />
      {/* Balanced radial & vertical scrim for crisp contrast on bright nebula cores and mobile edges */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(8,9,18,0.28)_0%,rgba(6,7,14,0.68)_70%,rgba(4,5,10,0.90)_100%)] sm:bg-[radial-gradient(ellipse_at_center,rgba(8,9,18,0.22)_0%,rgba(6,7,14,0.62)_72%,rgba(4,5,10,0.88)_100%)]" />
      <div className="absolute inset-0 bg-gradient-to-b from-[#06070d]/55 via-transparent to-[#06070d]/70 sm:from-[#06070d]/35 sm:to-[#06070d]/55" />
    </div>
  );
}
