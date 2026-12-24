import { useTranslation } from "react-i18next";
import { cn } from "@/lib";
import "@/components/ui/ai-aura.css";

export function AgentAvatar({ className }: { className?: string }) {
  const { t } = useTranslation("agent");
  return (
    <span
      role="img"
      aria-label={t("panel.agentName")}
      className={cn("raahi-ai-orb relative inline-flex items-center justify-center size-6 shrink-0", className)}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-[58%] fill-white text-white drop-shadow-[0_0_6px_rgba(255,255,255,0.95)]"
        aria-hidden="true"
      >
        <path d="M12 0C12 6.627 6.627 12 0 12C6.627 12 12 17.373 12 24C12 17.373 17.373 12 24 12C17.373 12 12 6.627 12 0Z" />
      </svg>
    </span>
  );
}
