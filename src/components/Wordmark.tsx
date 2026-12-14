/**
 * The Lodgebook wordmark: lowercase "lodge" in cream + "book" in gold, set on
 * the brand-teal (#123F3C) rounded chip so the teal reads on the app's dark
 * screens. Placeholder until the real logo lands — keep it typographic.
 */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block rounded-lg bg-[#123F3C] ring-1 ring-gold-400/35 px-2 py-0.5 font-bold lowercase leading-tight text-[#F4EEE1] ${className}`}
    >
      lodge<span className="text-[#E4A93C]">book</span>
    </span>
  );
}

/** Plain-text product name for titles, metadata, and copy. */
export const APP_NAME = "Lodgebook";
