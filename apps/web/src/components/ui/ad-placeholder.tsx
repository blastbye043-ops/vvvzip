import { cn } from "@/lib/utils";

export interface AdPlaceholderProps {
  /**
   * DOM id for the ad container.
   * Used to target the slot with AdSense code — keep stable across renders.
   */
  id: string;
  /** Ad unit type — controls default dimensions and layout hints. */
  type?: "banner" | "sidebar" | "responsive";
  /** Minimum reserved height on desktop viewports (px). Prevents CLS. */
  desktopHeight?: number;
  /** Minimum reserved height on mobile viewports (px). Prevents CLS. */
  mobileHeight?: number;
  /** Render this slot on desktop (≥768px) viewports. */
  showOnDesktop?: boolean;
  /** Render this slot on mobile (<768px) viewports. */
  showOnMobile?: boolean;
  /**
   * Show the visual placeholder label.
   * Set to false once real AdSense code is inserted into this slot —
   * the container stays and reserves space; Google controls the content.
   */
  showPlaceholder?: boolean;
  /** Extra class names forwarded to the outer container. */
  className?: string;
}

/**
 * AdPlaceholder — production-ready Google AdSense slot container.
 *
 * Usage:
 *   Development  → renders a styled placeholder label (showPlaceholder=true)
 *   Production   → replace inner content with <ins class="adsbygoogle" …> tag,
 *                  set showPlaceholder={false} to keep the reserved space.
 *
 * Accessibility:
 *   role="complementary" + aria-label="Advertisement" + tabIndex={-1}
 *   ensures keyboard navigation skips empty slots.
 *
 * CLS prevention:
 *   The container always reserves its minimum height so no layout shift
 *   occurs when the ad loads or when showPlaceholder is toggled.
 */
export function AdPlaceholder({
  id,
  type = "banner",
  desktopHeight,
  mobileHeight,
  showOnDesktop = true,
  showOnMobile = true,
  showPlaceholder = true,
  className,
}: AdPlaceholderProps) {
  const isSidebar = type === "sidebar";

  // Resolve effective heights
  const dHeight = desktopHeight ?? (isSidebar ? 600 : 90);
  const mHeight = mobileHeight ?? (isSidebar ? 600 : 100);

  // Visibility: build class string based on show flags
  const visibilityClass = cn(
    !showOnDesktop && !showOnMobile && "hidden",
    !showOnMobile && showOnDesktop && "hidden md:block",
    showOnMobile && !showOnDesktop && "md:hidden",
    showOnMobile && showOnDesktop && "block",
  );

  return (
    <aside
      id={id}
      role="complementary"
      aria-label="Advertisement"
      // tabIndex={-1} so keyboard nav skips empty slots
      tabIndex={-1}
      data-ad-slot={id}
      data-ad-type={type}
      className={cn(
        visibilityClass || "block",
        "w-full overflow-hidden outline-none",
        isSidebar && "max-w-[300px]",
        className,
      )}
      // Reserve the larger of mobile/desktop height so no breakpoint causes CLS
      style={{ minHeight: `${Math.max(mHeight, dHeight)}px` }}
    >
      {showPlaceholder ? (
        /*
         * Placeholder visual — remove or hide this block and replace with:
         *   <ins
         *     className="adsbygoogle"
         *     style={{ display: "block" }}
         *     data-ad-client="ca-pub-XXXXXXXXXXXXXXXX"
         *     data-ad-slot="XXXXXXXXXX"
         *     data-ad-format="auto"
         *     data-full-width-responsive="true"
         *   />
         * when going live with AdSense.
         */
        <div
          className="flex flex-col items-center justify-center w-full rounded-2xl border border-dashed border-white/[0.12] bg-[#18181b] text-muted-foreground/40 select-none pointer-events-none"
          aria-hidden="true"
          style={{
            // Visual height uses desktopHeight; outer <aside> handles CLS reservation.
            height: `${dHeight}px`,
            width: isSidebar ? "300px" : "100%",
          }}
        >
          <p className="text-[11px] font-semibold tracking-widest uppercase opacity-60">
            Advertisement
          </p>
          <p className="text-[10px] opacity-40 mt-0.5">
            Responsive Ad Space · Google AdSense Ready
          </p>
        </div>
      ) : (
        // Invisible space reservation — AdSense content fills this container
        <div
          aria-hidden="true"
          style={{ minHeight: `${mHeight}px`, width: "100%" }}
        />
      )}
    </aside>
  );
}
