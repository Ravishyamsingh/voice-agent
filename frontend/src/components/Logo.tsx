import { AudioLines } from "lucide-react";
import { joinClasses } from "./ui";

export function Logo({
  tone = "dark",
  compact = false,
}: {
  tone?: "dark" | "light";
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm">
        <AudioLines className="h-5 w-5" aria-hidden="true" />
      </span>
      {compact ? null : (
        <span className="leading-tight">
          <span
            className={joinClasses(
              "block text-sm font-semibold tracking-tight",
              tone === "dark" ? "text-slate-900" : "text-white",
            )}
          >
            Rapida Frontdesk
          </span>
          <span
            className={joinClasses(
              "block text-[11px] font-medium",
              tone === "dark" ? "text-slate-500" : "text-slate-400",
            )}
          >
            AI voice receptionist
          </span>
        </span>
      )}
    </div>
  );
}
