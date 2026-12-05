import { cn } from "@/lib/utils";
import { LucideIcon } from "lucide-react";

interface KpiCardProps {
  title: string;
  value: string;
  /** Línea secundaria debajo del valor (ej. "10 ventas · 5 clientes") */
  detail?: string;
  change?: number;
  /** Texto que acompaña al %: por defecto "vs anterior" */
  changeLabel?: string;
  /** Texto gris que se muestra cuando no hay % para mostrar (ej. "Sin ventas en ...") */
  note?: string;
  icon: LucideIcon;
  variant?: "default" | "success" | "warning" | "destructive";
  onClick?: () => void;
}

const variantStyles = {
  default: "bg-card",
  success: "bg-card border-success/20",
  warning: "bg-card border-warning/20",
  destructive: "bg-card border-destructive/20",
};

const iconVariantStyles = {
  default: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
  destructive: "bg-destructive/10 text-destructive",
};

export const KpiCard = ({
  title, value, detail, change, changeLabel = "vs anterior", note, icon: Icon, variant = "default", onClick,
}: KpiCardProps) => {
  return (
    <div
      className={cn(
        "rounded-xl border p-6 transition-shadow hover:shadow-lg",
        variantStyles[variant],
        onClick && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      )}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-display font-bold text-card-foreground">{value}</p>
          {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
          {change !== undefined ? (
            <p className={cn("mt-1 text-sm font-medium", change >= 0 ? "text-success" : "text-destructive")}>
              {change >= 0 ? "+" : ""}{change.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% {changeLabel}
            </p>
          ) : note ? (
            <p className="mt-1 text-sm text-muted-foreground">{note}</p>
          ) : null}
        </div>
        <div className={cn("rounded-lg p-3", iconVariantStyles[variant])}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
};
