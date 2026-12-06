import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FiltroHistorialEstado } from "@/hooks/useFiltroHistorial";
import { cn } from "@/lib/utils";

// ── Filtro de historiales: "Ver últimas N" + Desde/Hasta ─────────────────────
// Lo usan Reportes (pestañas Ventas y Cuentas), la sección Ventas y la sección Cuentas.
// El estado vive en useFiltroHistorial() (src/hooks), uno por cada uso.

interface FiltroHistorialProps {
  filtro: FiltroHistorialEstado;
  id: string;                         // prefijo para los id de los inputs
  unidad: { singular: string; plural: string; femenino?: boolean };
  mostrados: number;
  total: number;                      // total dentro de los filtros (antes del tope)
  /** Filtros propios de la pantalla (ej. Cliente en Ventas), se muestran primero */
  children?: ReactNode;
  /** Si la pantalla tiene filtros propios activos, "Limpiar filtros" también los limpia */
  extraActivo?: boolean;
  onLimpiarExtra?: () => void;
  className?: string;
}

export function FiltroHistorial({
  filtro, id, unidad, mostrados, total, children, extraActivo = false, onLimpiarExtra, className,
}: FiltroHistorialProps) {
  const hayFiltros = filtro.hayRango || extraActivo;
  return (
    <div className={cn("flex flex-wrap items-end gap-4", className)}>
      {children}
      <div className="space-y-1">
        <Label htmlFor={`${id}-cantidad`} className="text-xs text-muted-foreground">
          {unidad.femenino ? "Ver últimas" : "Ver últimos"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-cantidad`}
            type="number"
            min={1}
            step={1}
            value={filtro.cantidad}
            onChange={(e) => filtro.setCantidad(e.target.value)}
            className="h-9 w-20"
          />
          <span className="text-sm text-muted-foreground">{unidad.plural}</span>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-desde`} className="text-xs text-muted-foreground">Desde</Label>
        <Input id={`${id}-desde`} type="date" value={filtro.desde} max={filtro.hasta || undefined}
          onChange={(e) => filtro.setDesde(e.target.value)} className="h-9 w-40" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-hasta`} className="text-xs text-muted-foreground">Hasta</Label>
        <Input id={`${id}-hasta`} type="date" value={filtro.hasta} min={filtro.desde || undefined}
          onChange={(e) => filtro.setHasta(e.target.value)} className="h-9 w-40" />
      </div>
      {(filtro.modificado || extraActivo) && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => { filtro.limpiar(); onLimpiarExtra?.(); }}
        >
          <X className="h-4 w-4" />
          Limpiar filtros
        </Button>
      )}
      <p className="ml-auto text-sm text-muted-foreground">
        {filtro.rangoInvalido
          ? <span className="text-destructive">"Desde" no puede ser posterior a "Hasta"</span>
          : `Mostrando ${mostrados} de ${total} ${total === 1 ? unidad.singular : unidad.plural}${hayFiltros ? " filtrad" + (unidad.femenino ? (total === 1 ? "a" : "as") : (total === 1 ? "o" : "os")) : ""}`}
      </p>
    </div>
  );
}
