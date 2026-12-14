/**
 * The Lodgebook logo: the open-book-roof mark (a gold gable over two cream
 * pages) beside lowercase "lodge" in cream + "book" in gold, on a brand-teal
 * (#123F3C) chip so it reads on any screen. Sizes follow the font size.
 * Same geometry as public/logo-mark.svg and the app icons.
 */
export function LogoMark({ className = "", title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path d="M7 34 L32 13 L57 34" fill="none" stroke="#E4A93C" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 38 C18 35 26 36 30 40 V55 C26 51 18 50 10 53 Z" fill="#F4EEE1" />
      <path d="M54 38 C46 35 38 36 34 40 V55 C38 51 46 50 54 53 Z" fill="#F4EEE1" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg bg-[#123F3C] px-2 py-0.5 font-bold lowercase leading-tight text-[#F4EEE1] ring-1 ring-gold-400/35 ${className}`}
    >
      <LogoMark className="h-[1.15em] w-[1.15em] shrink-0" />
      <span>
        lodge<span className="text-[#E4A93C]">book</span>
      </span>
    </span>
  );
}

/** Plain-text product name for titles, metadata, and copy. */
export const APP_NAME = "Lodgebook";
