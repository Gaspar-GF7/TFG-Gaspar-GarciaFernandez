import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import {
  AlertTriangle, TrendingUp, RotateCcw, Users, XCircle, Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AppLayout } from "@/components/AppLayout";
import { api, calcEstado, type DetalleVenta, type CuentaMovimiento, type ItemInventario } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmtCurrency = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n);

function fmtFecha(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "—";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function fmtFechaExcel(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

/** Fecha (timestamp ISO) → 'YYYY-MM-DD' del día en Argentina, para comparar con los <input type="date"> */
const diaArgentina = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

const TOPE_POR_DEFECTO = 20;

// ── Filtro de historial (cantidad + desde/hasta) ──────────────────────────────
// Lo usan las pestañas Ventas y Cuentas. Cada pestaña tiene su propio estado.

function useFiltroHistorial() {
  const [cantidad, setCantidad] = useState(String(TOPE_POR_DEFECTO));
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");

  const rangoInvalido = desde !== "" && hasta !== "" && desde > hasta;
  // Si el campo queda vacío o con algo inválido, se usa el tope por defecto
  const limite = Math.max(1, Math.floor(Number(cantidad)) || TOPE_POR_DEFECTO);

  /** ¿La fecha (ISO) cae dentro del rango elegido? Compara días argentinos. */
  const enRango = (iso: string) => {
    if (rangoInvalido) return false;
    const dia = diaArgentina(iso);
    return (!desde || dia >= desde) && (!hasta || dia <= hasta);
  };

  return {
    cantidad, setCantidad, desde, setDesde, hasta, setHasta,
    rangoInvalido, limite, enRango,
    hayRango: desde !== "" || hasta !== "",
    modificado: desde !== "" || hasta !== "" || cantidad !== String(TOPE_POR_DEFECTO),
    limpiar: () => { setCantidad(String(TOPE_POR_DEFECTO)); setDesde(""); setHasta(""); },
  };
}

function FiltroHistorial({ filtro, id, unidad, mostrados, total }: {
  filtro: ReturnType<typeof useFiltroHistorial>;
  id: string;                               // prefijo para los id de los inputs
  unidad: { singular: string; plural: string };
  mostrados: number;
  total: number;                            // total dentro del rango (antes del tope)
}) {
  return (
    <div className="flex flex-wrap items-end gap-4 border-b px-4 py-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-cantidad`} className="text-xs text-muted-foreground">Ver últimas</Label>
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
      {filtro.modificado && (
        <Button variant="ghost" size="sm" onClick={filtro.limpiar}>Limpiar filtros</Button>
      )}
      <p className="ml-auto text-sm text-muted-foreground">
        {filtro.rangoInvalido
          ? <span className="text-destructive">"Desde" no puede ser posterior a "Hasta"</span>
          : `Mostrando ${mostrados} de ${total} ${total === 1 ? unidad.singular : unidad.plural}${filtro.hayRango ? " del rango" : ""}`}
      </p>
    </div>
  );
}

const MESES_CORTOS =["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** '2026-11' → 'nov 26' (sin pasar por Date, para no depender de la zona horaria) */
function etiquetaMes(yyyyMm: string): string {
  const [anio, mes] = yyyyMm.split("-");
  return `${MESES_CORTOS[Number(mes) - 1]} ${anio.slice(2)}`;
}

// ── MetricCard ────────────────────────────────────────────────────────────────

function MetricCard({ title, value, sub, sub2, icon: Icon, variant = "default" }: {
  title: string; value: string; sub?: string;
  /** Segunda línea opcional debajo de "sub" */
  sub2?: string;
  icon: React.ElementType; variant?: "default" | "warning" | "destructive" | "success";
}) {
  const color = {
    default:     "bg-primary/10 text-primary",
    warning:     "bg-warning/10 text-warning",
    destructive: "bg-destructive/10 text-destructive",
    success:     "bg-success/10 text-success",
  }[variant];
  return (
    <div className="rounded-xl border bg-card p-6">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-display font-bold text-card-foreground">{value}</p>
          {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
          {sub2 && <p className="text-sm text-muted-foreground">{sub2}</p>}
        </div>
        <div className={cn("rounded-lg p-3", color)}><Icon className="h-5 w-5" /></div>
      </div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="rounded-xl border bg-card p-6 space-y-3">
      <div className="h-4 w-32 rounded bg-muted animate-pulse" />
      <div className="h-8 w-24 rounded bg-muted animate-pulse" />
    </div>
  );
}

function TableSkeleton({ cols }: { cols: number }) {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex gap-4">
          {Array.from({ length: cols }).map((_, j) => (
            <div key={j} className="h-5 flex-1 rounded bg-muted animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

// ── Guard ─────────────────────────────────────────────────────────────────────

const Reportes = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user && user.rol !== "administrador") {
      toast.error("No tenés permiso para acceder a Reportes");
      navigate("/", { replace: true });
    }
  }, [user, loading, navigate]);

  if (loading || !user || user.rol !== "administrador") return null;
  return <ReportesContent />;
};

// ── Tab types ─────────────────────────────────────────────────────────────────

type Tab = "ventas" | "stock" | "cuentas";
const TABS: { id: Tab; label: string }[] = [
  { id: "ventas",  label: "Ventas"  },
  { id: "stock",   label: "Stock"   },
  { id: "cuentas", label: "Cuentas" },
];

// ── Sub-tables ────────────────────────────────────────────────────────────────

function VentasTable({ detalles, isLoading }: { detalles: DetalleVenta[]; isLoading: boolean }) {
  if (isLoading) return <TableSkeleton cols={6} />;
  if (!detalles.length) return <p className="text-sm text-muted-foreground text-center py-10">Sin ventas para mostrar</p>;
  return (
    <table className="w-full text-sm">
      <thead className="border-b bg-muted/50">
        <tr>
          {["Fecha", "Cliente", "Producto", "Cantidad", "Precio Unitario", "Total"].map(h => (
            <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {detalles.map(d => (
          <tr key={d.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
            <td className="px-4 py-3 text-muted-foreground">{fmtFecha(d.fecha)}</td>
            <td className="px-4 py-3 font-medium">{d.cliente_nombre}</td>
            <td className="px-4 py-3">{d.item_nombre}</td>
            <td className="px-4 py-3 text-right tabular-nums">{Number(d.cantidad).toLocaleString("es-AR")}</td>
            <td className="px-4 py-3 text-right tabular-nums">{fmtCurrency(Number(d.precio_unitario))}</td>
            <td className="px-4 py-3 text-right tabular-nums font-medium">
              {fmtCurrency(Number(d.cantidad) * Number(d.precio_unitario))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const ESTADO_BADGE: Record<string, string> = {
  ok:      "bg-success/10 text-success",
  bajo:    "bg-warning/10 text-warning",
  critico: "bg-destructive/10 text-destructive",
};
const ESTADO_LABEL: Record<string, string> = {
  ok: "Normal", bajo: "Bajo", critico: "Crítico",
};

function StockTable({ inventario, isLoading }: { inventario: ItemInventario[]; isLoading: boolean }) {
  if (isLoading) return <TableSkeleton cols={6} />;
  if (!inventario.length) return <p className="text-sm text-muted-foreground text-center py-10">Sin ítems en inventario</p>;
  return (
    <table className="w-full text-sm">
      <thead className="border-b bg-muted/50">
        <tr>
          {["Producto", "Categoría", "Unidad", "Stock Actual", "Punto de Reorden", "Estado"].map(h => (
            <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {inventario.map(i => {
          const estado = calcEstado(Number(i.stock_actual), Number(i.punto_reorden));
          return (
            <tr key={i.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
              <td className="px-4 py-3 font-medium">{i.nombre}</td>
              <td className="px-4 py-3 text-muted-foreground">{i.categoria ?? "—"}</td>
              <td className="px-4 py-3 text-muted-foreground">{i.unidad_medida ?? "—"}</td>
              <td className="px-4 py-3 text-right tabular-nums">
                {Number(i.stock_actual).toLocaleString("es-AR")}
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                {Number(i.punto_reorden).toLocaleString("es-AR")}
              </td>
              <td className="px-4 py-3">
                <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", ESTADO_BADGE[estado])}>
                  {ESTADO_LABEL[estado]}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type MovimientoCuentaReporte = CuentaMovimiento & { _entidad: "Cliente" | "Proveedor" };

function CuentasTable({ movimientos: todas, isLoading }: { movimientos: MovimientoCuentaReporte[]; isLoading: boolean }) {
  if (isLoading) return <TableSkeleton cols={7} />;
  if (!todas.length) return <p className="text-sm text-muted-foreground text-center py-10">Sin movimientos para mostrar</p>;
  return (
    <table className="w-full text-sm">
      <thead className="border-b bg-muted/50">
        <tr>
          {["Nombre", "", "Movimiento", "Monto", "Saldo Actual", "Fecha", "Vencimiento"].map((h, i) => (
            <th key={i} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {todas.map((c) => (
          <tr key={`${c._entidad}-${c.id}`} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
            <td className="px-4 py-3 font-medium">{c.entidad_nombre}</td>
            <td className="px-4 py-3">
              <span className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                c._entidad === "Cliente"
                  ? "bg-primary/10 text-primary"
                  : "bg-purple-500/10 text-purple-600"
              )}>
                {c._entidad}
              </span>
            </td>
            <td className="px-4 py-3">
              <span className={cn(
                "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
                c.tipo === "factura"
                  ? "bg-warning/10 text-warning"
                  : "bg-success/10 text-success"
              )}>
                {c.tipo === "factura" ? "Factura" : "Pago"}
              </span>
            </td>
            <td className="px-4 py-3 text-right tabular-nums">{fmtCurrency(Number(c.monto))}</td>
            <td className="px-4 py-3 text-right tabular-nums font-medium">{fmtCurrency(Number(c.saldo_actual))}</td>
            <td className="px-4 py-3 text-muted-foreground">{fmtFecha(c.fecha)}</td>
            <td className="px-4 py-3 text-muted-foreground">{fmtFecha(c.vencimiento)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Main content ──────────────────────────────────────────────────────────────

function ReportesContent() {
  const hoy = new Date();
  const [activeTab, setActiveTab] = useState<Tab>("ventas");

  // Filtros de los historiales: cuántos registros mostrar y rango de fechas opcional
  const filtroVentas  = useFiltroHistorial();
  const filtroCuentas = useFiltroHistorial();

  const { data: detalles = [], isLoading: loadD } = useQuery({
    queryKey: ["ventas-detalles"],
    queryFn: () => api.ventas.getDetalles(),
  });

  const { data: movimientos = [], isLoading: loadM, isError: errM } = useQuery({
    queryKey: ["movimientos"],
    queryFn: () => api.movimientos.getAll(),
  });

  const { data: cuentasClientes = [], isLoading: loadCC, isError: errCC } = useQuery({
    queryKey: ["cuentas-clientes"],
    queryFn: () => api.cuentas.getClientes(),
  });

  const { data: cuentasProveedores = [], isLoading: loadCP } = useQuery({
    queryKey: ["cuentas-proveedores"],
    queryFn: () => api.cuentas.getProveedores(),
  });

  const { data: inventario = [], isLoading: loadI } = useQuery({
    queryKey: ["inventario"],
    queryFn: () => api.inventario.getAll(),
  });

  // Ventas por mes del año en curso: de enero al mes actual (diciembre → 12 meses)
  const anioActual = hoy.getFullYear();
  const mesesDelAnio = hoy.getMonth() + 1;
  const { data: ventasMes = [], isLoading: loadVM, isError: errVM } = useQuery({
    queryKey: ["ventas-por-mes", mesesDelAnio],
    queryFn: () => api.dashboard.ventasPorMes(mesesDelAnio),
  });

  // Saldo total, saldo por cliente y aging vienen calculados del backend con la misma
  // base: la suma de los buckets del aging es igual al saldo total.
  const { data: resumenCC, isLoading: loadRC, isError: errRC } = useQuery({
    queryKey: ["cuentas-clientes-resumen"],
    queryFn: () => api.dashboard.cuentasClientes(),
  });

  const isLoading = loadM || loadCC || loadI || loadD || loadCP || loadVM || loadRC;
  const isError   = errVM || errM || errCC || errRC;

  // ── Analytics ──────────────────────────────────────────────────────────────

  const agingChart = resumenCC?.aging ?? [];

  // Riesgo de mora por CUENTAS (backend): de los clientes que hoy deben algo, qué % tiene
  // al menos una factura vencida e impaga. Antes se contaban todas las facturas vencidas
  // del historial (392 con solo 6 clientes), aunque ya estuvieran pagadas.
  const cuentasConSaldo = resumenCC?.cuentas.con_saldo ?? 0;
  const cuentasVencidas = resumenCC?.cuentas.vencidas ?? 0;
  const riesgoMora = cuentasConSaldo > 0
    ? Math.round((cuentasVencidas / cuentasConSaldo) * 100)
    : 0;

  // Dato complementario: qué parte del saldo pendiente ya está vencida (en $), con los
  // mismos buckets del aging, así coincide con el gráfico de antigüedad de deuda.
  const BUCKETS_VENCIDOS = ['vencido_30', 'vencido_60', 'vencido_mas_60'];
  const saldoVencido = agingChart
    .filter(b => BUCKETS_VENCIDOS.includes(b.clave))
    .reduce((s, b) => s + b.monto, 0);
  const saldoTotalCC = resumenCC?.saldo_total ?? 0;
  const pctSaldoVencido = saldoTotalCC > 0 ? Math.round((saldoVencido / saldoTotalCC) * 100) : 0;

  // Antes se tomaba el saldo del movimiento MÁS VIEJO de cada cliente (la API ordena
  // por fecha DESC y el reduce se quedaba con el último recorrido). Ahora el backend
  // devuelve el saldo del último movimiento de cada cliente.
  const totalSaldo = resumenCC?.saldo_total ?? 0;
  const clientesConSaldo = (resumenCC?.clientes ?? []).filter(c => c.saldo > 0); // ya vienen ordenados
  const concentracion = clientesConSaldo
    .slice(0, 5)
    .map(c => ({ ...c, pct: totalSaldo > 0 ? Math.round((c.saldo / totalSaldo) * 100) : 0 }));
  const top3Pct = totalSaldo > 0
    ? Math.round((clientesConSaldo.slice(0, 3).reduce((s, c) => s + c.saldo, 0) / totalSaldo) * 100)
    : 0;

  const hace30 = new Date(hoy); hace30.setDate(hoy.getDate() - 30);
  const salidasRecientes = movimientos
    .filter(m => m.tipo === "salida" && new Date(m.fecha) >= hace30)
    .reduce((s, m) => s + Number(m.cantidad), 0);
  const stockPromedio = inventario.length > 0
    ? inventario.reduce((s, i) => s + Number(i.stock_actual), 0) / inventario.length
    : 1;
  const rotacion = stockPromedio > 0 ? (salidasRecientes / stockPromedio).toFixed(2) : "—";

  // El backend agrupa por mes en hora argentina y devuelve 'YYYY-MM' como texto:
  // la etiqueta se arma con ese string, sin new Date() (que lo tomaría como UTC y
  // en UTC-3 lo correría al último día del mes anterior).
  const ventasPorMes = ventasMes.map((m) => ({
    ...m,
    // "(en curso)" va solo en el tooltip: con 12 meses, en el eje tapaba la etiqueta de noviembre
    label: etiquetaMes(m.mes),
  }));

  // ── Historial de ventas (filtros) ──────────────────────────────────────────
  // Cada fila de la tabla es una línea de detalle (un producto de una venta). El tope se
  // aplica sobre VENTAS, no sobre líneas: se muestran todas las líneas de las últimas N ventas.
  // "detalles" ya viene ordenado por fecha descendente desde el backend.
  const detallesRango = detalles.filter((d) => filtroVentas.enRango(d.fecha));
  const ventasRango = [...new Set(detallesRango.map((d) => d.venta_id))];
  const ventasVisibles = new Set(ventasRango.slice(0, filtroVentas.limite));
  const detallesVisibles = detallesRango.filter((d) => ventasVisibles.has(d.venta_id));

  // ── Historial de cuentas (filtros) ─────────────────────────────────────────
  // Clientes y proveedores juntos, del más reciente al más viejo (antes se listaban
  // todos los de clientes y después todos los de proveedores). El tope cuenta movimientos.
  const movimientosCuentasRango: MovimientoCuentaReporte[] = [
    ...cuentasClientes.map(c => ({ ...c, _entidad: "Cliente" as const })),
    ...cuentasProveedores.map(c => ({ ...c, _entidad: "Proveedor" as const })),
  ]
    .filter((c) => filtroCuentas.enRango(c.fecha))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
  const movimientosCuentasVisibles = movimientosCuentasRango.slice(0, filtroCuentas.limite);

  // ── Export ─────────────────────────────────────────────────────────────────

  function exportarExcel() {
    const fechaHoy = new Date().toISOString().slice(0, 10);
    const filename = `Reporte_GestionPro_${fechaHoy}.xlsx`;
    let rows: Record<string, string | number>[] = [];
    let sheetName: string;

    switch (activeTab) {
      case "ventas": {
        sheetName = "Ventas";
        // Exporta lo mismo que se ve en la tabla (filtros de cantidad y fechas aplicados)
        rows = detallesVisibles.map(d => ({
          Fecha: fmtFechaExcel(d.fecha),
          Cliente: d.cliente_nombre,
          Producto: d.item_nombre,
          Cantidad: Number(d.cantidad),
          "Precio Unitario": Number(d.precio_unitario),
          Total: Math.round(Number(d.cantidad) * Number(d.precio_unitario) * 100) / 100,
        }));
        break;
      }
      case "stock": {
        sheetName = "Stock";
        rows = inventario.map(i => {
          const e = calcEstado(Number(i.stock_actual), Number(i.punto_reorden));
          return {
            Producto: i.nombre,
            Categoría: i.categoria ?? "—",
            Unidad: i.unidad_medida ?? "—",
            "Stock Actual": Number(i.stock_actual),
            "Punto de Reorden": Number(i.punto_reorden),
            Estado: e === "ok" ? "Normal" : e === "bajo" ? "Bajo" : "Crítico",
          };
        });
        break;
      }
      case "cuentas": {
        sheetName = "Cuentas";
        // Igual que en ventas: exporta lo que se ve con los filtros aplicados
        rows = movimientosCuentasVisibles.map(c => ({
          "Cliente/Proveedor": c.entidad_nombre,
          Entidad: c._entidad,
          Tipo: c.tipo === "factura" ? "Factura" : "Pago",
          Monto: Number(c.monto),
          "Saldo Actual": Number(c.saldo_actual),
          Fecha: fmtFechaExcel(c.fecha),
          Vencimiento: fmtFechaExcel(c.vencimiento),
          Observación: c.observacion ?? "",
        }));
        break;
      }
    }

    if (!rows.length) {
      toast.warning("No hay datos para exportar en esta sección");
      return;
    }

    const ws = XLSX.utils.json_to_sheet(rows);
    const keys = Object.keys(rows[0]);
    ws["!cols"] = keys.map(key => ({
      wch: Math.max(key.length + 2, ...rows.map(r => String(r[key] ?? "").length + 1)),
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, filename);
    toast.success(`"${filename}" descargado`);
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <AppLayout>
      <div className="space-y-8">

        {/* Header */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-display font-bold text-foreground">Reportes</h1>
            <p className="mt-1 text-muted-foreground">Análisis financiero y operativo</p>
          </div>
          <Button onClick={exportarExcel} disabled={isLoading} className="shrink-0">
            <Download className="h-4 w-4 mr-2" />
            Exportar Excel
          </Button>
        </div>

        {isError && (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3">
            <XCircle className="h-5 w-5 text-destructive shrink-0" />
            <p className="text-sm text-destructive">Error al cargar datos de reportes</p>
          </div>
        )}

        {/* Metrics */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
          ) : (
            <>
              <MetricCard
                title="Riesgo de mora"
                value={`${riesgoMora}%`}
                sub={`${cuentasVencidas} de ${cuentasConSaldo} ${cuentasVencidas === 1 ? "cuenta vencida" : "cuentas vencidas"}`}
                sub2={`${pctSaldoVencido}% del saldo vencido`}
                icon={AlertTriangle}
                variant={riesgoMora > 30 ? "destructive" : riesgoMora > 10 ? "warning" : "success"}
              />
              <MetricCard
                title="Concentración top 3"
                value={`${top3Pct}%`}
                sub="del saldo en 3 clientes"
                icon={Users}
                variant={top3Pct > 60 ? "warning" : "default"}
              />
              <MetricCard
                title="Saldo total clientes"
                value={fmtCurrency(totalSaldo)}
                sub="cuentas por cobrar"
                icon={TrendingUp}
                variant={totalSaldo > 0 ? "destructive" : "success"}
              />
              <MetricCard
                title="Rotación de stock"
                value={`${rotacion}x`}
                sub="últimos 30 días"
                icon={RotateCcw}
                variant="default"
              />
            </>
          )}
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border bg-card p-6">
            <h3 className="font-display font-semibold text-card-foreground">
              Aging de cuentas por cobrar
            </h3>
            <p className="text-sm text-muted-foreground mb-4">
              Saldo pendiente por vencimiento · Total {fmtCurrency(totalSaldo)}
            </p>
            {isLoading ? (
              <div className="h-[250px] flex items-center justify-center">
                <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={agingChart} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(220,13%,91%)" horizontal={false} />
                  <XAxis type="number" stroke="hsl(220,10%,46%)" fontSize={12}
                    tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                  <YAxis type="category" dataKey="label" stroke="hsl(220,10%,46%)" fontSize={12} width={125} />
                  <Tooltip
                    contentStyle={{ background: "hsl(0,0%,100%)", border: "1px solid hsl(220,13%,91%)", borderRadius: "8px" }}
                    formatter={(v: number, _name, item) => [
                      `${fmtCurrency(v)} · ${item.payload.facturas} ${item.payload.facturas === 1 ? "factura" : "facturas"}`,
                      "Saldo pendiente",
                    ]}
                  />
                  <Bar dataKey="monto" fill="hsl(36,90%,50%)" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="rounded-xl border bg-card p-6">
            <h3 className="font-display font-semibold text-card-foreground mb-4">
              Concentración por cliente
            </h3>
            {isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-10 rounded bg-muted animate-pulse" />
                ))}
              </div>
            ) : concentracion.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">Sin saldos pendientes</p>
            ) : (
              <div className="space-y-3">
                {concentracion.map((c, i) => (
                  <div key={i}>
                    <div className="flex items-center justify-between text-sm mb-1">
                      <span className="font-medium text-card-foreground truncate mr-2">{c.nombre}</span>
                      <span className="text-muted-foreground shrink-0">
                        {fmtCurrency(c.saldo)} · {c.pct}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${c.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border bg-card p-6">
          <h3 className="font-display font-semibold text-card-foreground mb-4">Ventas por mes — {anioActual}</h3>
          {isLoading ? (
            <div className="h-[220px] flex items-center justify-center">
              <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            </div>
          ) : ventasPorMes.every((m) => m.cantidad === 0) ? (
            <p className="text-sm text-muted-foreground text-center py-10">Sin ventas registradas</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={ventasPorMes}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(220,13%,91%)" />
                <XAxis dataKey="label" stroke="hsl(220,10%,46%)" fontSize={12} />
                <YAxis stroke="hsl(220,10%,46%)" fontSize={12}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  contentStyle={{ background: "hsl(0,0%,100%)", border: "1px solid hsl(220,13%,91%)", borderRadius: "8px" }}
                  labelFormatter={(label, items) =>
                    items?.[0]?.payload?.en_curso ? `${label} (en curso)` : label
                  }
                  formatter={(v: number, _name, item) => [
                    `${fmtCurrency(v)} · ${item.payload.cantidad} ${item.payload.cantidad === 1 ? "venta" : "ventas"}`,
                    "Ventas",
                  ]}
                />
                <Bar dataKey="total" fill="hsl(36,90%,50%)" radius={[4, 4, 0, 0]}>
                  {/* El mes en curso va más tenue: todavía no está completo */}
                  {ventasPorMes.map((m) => (
                    <Cell key={m.mes} fillOpacity={m.en_curso ? 0.45 : 1} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Tabs + data tables */}
        <div className="rounded-xl border bg-card overflow-hidden">
          <div className="flex border-b">
            {TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "px-5 py-3 text-sm font-medium border-b-2 -mb-px transition-colors",
                  activeTab === tab.id
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {activeTab === "ventas" && (
            <FiltroHistorial
              filtro={filtroVentas}
              id="ventas"
              unidad={{ singular: "venta", plural: "ventas" }}
              mostrados={ventasVisibles.size}
              total={ventasRango.length}
            />
          )}
          {activeTab === "cuentas" && (
            <FiltroHistorial
              filtro={filtroCuentas}
              id="cuentas"
              unidad={{ singular: "movimiento", plural: "movimientos" }}
              mostrados={movimientosCuentasVisibles.length}
              total={movimientosCuentasRango.length}
            />
          )}
          <div className="overflow-x-auto">
            {activeTab === "ventas"  && <VentasTable  detalles={detallesVisibles} isLoading={loadD} />}
            {activeTab === "stock"   && <StockTable   inventario={inventario} isLoading={loadI} />}
            {activeTab === "cuentas" && (
              <CuentasTable movimientos={movimientosCuentasVisibles} isLoading={loadCC || loadCP} />
            )}
          </div>
        </div>

      </div>
    </AppLayout>
  );
}

export default Reportes;
