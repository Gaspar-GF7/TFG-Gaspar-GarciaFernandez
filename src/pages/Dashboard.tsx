import { useState } from "react";
import { DollarSign, ShoppingCart, Package, AlertTriangle, XCircle, ArrowUp, ArrowDown, X } from "lucide-react";
import { BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AppLayout } from "@/components/AppLayout";
import { KpiCard } from "@/components/KpiCard";
import { Tooltip as UiTooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, calcEstado, type PeriodoDashboard, type VentasPeriodo } from "@/lib/api";
import { useSocket } from "@/hooks/useSocket";
import { cn } from "@/lib/utils";

const formatCurrency = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n);

/** 'YYYY-MM-DD' → 'DD/MM' sin pasar por Date */
const fmtDiaMes = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

const fmtUnidades = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });

const PERIODOS: { valor: PeriodoDashboard; label: string }[] = [
  { valor: "semanal", label: "Semanal" },
  { valor: "mensual", label: "Mensual" },
  { valor: "trimestral", label: "Trimestral" },
  { valor: "anual", label: "Anual" },
];

type PuntoVentas = VentasPeriodo["serie"][number];

/** Tooltip del gráfico: fecha completa, monto y cantidad de ventas del intervalo */
function VentasTooltip({ active, payload }: { active?: boolean; payload?: { payload: PuntoVentas }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-sm shadow-sm">
      <p className="font-medium text-card-foreground first-letter:uppercase">
        {p.detalle}{p.en_curso ? " (en curso)" : ""}
      </p>
      <p className="text-primary font-semibold">{formatCurrency(p.total)}</p>
      <p className="text-xs text-muted-foreground">
        {/* Con filtro de producto también se muestran las unidades vendidas */}
        {p.unidades !== null && `${fmtUnidades(p.unidades)} u · `}
        {p.cantidad} {p.cantidad === 1 ? "venta" : "ventas"}
      </p>
    </div>
  );
}

function KpiSkeleton() {
  return (
    <div className="rounded-xl border p-6 bg-card space-y-3">
      <div className="h-4 w-24 rounded bg-muted animate-pulse" />
      <div className="h-8 w-32 rounded bg-muted animate-pulse" />
      <div className="h-3 w-20 rounded bg-muted animate-pulse" />
    </div>
  );
}

const Dashboard = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  useSocket({
    'venta:nueva': () => {
      queryClient.invalidateQueries({ queryKey: ['ventas-periodo'] });
      queryClient.invalidateQueries({ queryKey: ['resumen-mes'] });
      queryClient.invalidateQueries({ queryKey: ['top-productos'] });
      queryClient.invalidateQueries({ queryKey: ['inventario'] });
      queryClient.invalidateQueries({ queryKey: ['movimientos'] });
    },
    'stock:actualizado': () => {
      queryClient.invalidateQueries({ queryKey: ['inventario'] });
      queryClient.invalidateQueries({ queryKey: ['movimientos'] });
    },
  });

  const { data: inventario = [], isLoading: loadInv, isError: errInv } = useQuery({
    queryKey: ['inventario'],
    queryFn: () => api.inventario.getAll(),
  });

  // Período del Dashboard: lo comparten el gráfico de ventas y el Top productos
  const [periodo, setPeriodo] = useState<PeriodoDashboard>('semanal');

  // Filtrado cruzado: al tocar una papa en Top productos, el gráfico de ventas muestra solo
  // lo facturado de esa papa. null = todas las ventas. Se mantiene al cambiar de período.
  const [productoSel, setProductoSel] = useState<number | null>(null);
  const toggleProducto = (id: number) => setProductoSel((actual) => (actual === id ? null : id));

  // Serie del gráfico armada en el backend (días argentinos, 0 donde no hubo ventas).
  // keepPreviousData: al cambiar de papa o período se ve el gráfico anterior hasta que llega el nuevo.
  const { data: ventasData, isLoading: loadVentas, isFetching: fetchVentas, isError: errVentas } = useQuery({
    queryKey: ['ventas-periodo', periodo, productoSel],
    queryFn: () => api.dashboard.ventas(periodo, productoSel),
    placeholderData: keepPreviousData,
  });

  const { data: topData, isLoading: loadTop, isError: errTop } = useQuery({
    queryKey: ['top-productos', periodo],
    queryFn: () => api.dashboard.topProductos(periodo),
  });

  // KPIs de hoy y del mes, calculados en el backend en días argentinos.
  // El comparativo es "mismo período": del 1 al día N de este mes vs del 1 al día N del anterior.
  const { data: resumen, isLoading: loadRes, isError: errRes } = useQuery({
    queryKey: ['resumen-mes'],
    queryFn: () => api.dashboard.resumenMes(),
  });

  // El gráfico tiene su propio spinner (loadVentas) para no ocultar los KPIs al cambiar de período
  const isLoading = loadInv || loadTop || loadRes;
  const isError   = errVentas || errInv || errTop || errRes;

  // ── Derivaciones ────────────────────────────────────────────────────────────
  const ventasHoy       = resumen?.hoy.total ?? 0;
  const ventasMes       = resumen?.actual.total ?? 0;
  const ventasMesCambio = resumen?.variacion_total ?? null;
  const cantVentasMes   = resumen?.actual.cantidad ?? 0;
  const clientesMes     = resumen?.actual.clientes ?? 0;
  // Ticket promedio = ingresos del mes / cantidad de ventas (calculado en el backend)
  const ticketMes       = resumen?.actual.ticket_promedio ?? null;
  const ticketCambio    = resumen?.variacion_ticket ?? null;

  const alertCount = inventario.filter(
    (i) => calcEstado(Number(i.stock_actual), Number(i.punto_reorden)) !== 'ok'
  ).length;

  const criticoCount = inventario.filter(
    (i) => calcEstado(Number(i.stock_actual), Number(i.punto_reorden)) === 'critico'
  ).length;

  // ── Gráfico de ventas del período ────────────────────────────────────────────
  const serie = ventasData?.serie ?? [];
  const resumenVentas = ventasData?.resumen;
  // Nombre del producto filtrado (lo confirma el backend en la respuesta)
  const productoFiltrado = productoSel !== null ? ventasData?.producto ?? null : null;

  // ── Top Productos ────────────────────────────────────────────────────────────
  // Sale de detalle_venta (ventas reales) para el período seleccionado y compara contra
  // el período anterior de igual duración. Antes se armaba con movimientos de salida de
  // TODO el historial, mientras la variación comparaba el mes en curso con el anterior.
  const topProducts = (topData?.productos ?? []).slice(0, 5);
  const periodoAnteriorTxt = topData
    ? `${fmtDiaMes(topData.desde_anterior)} al ${fmtDiaMes(topData.hasta_anterior)}`
    : "";

  return (
    <AppLayout>
      <div className="space-y-8">
        <div>
          <h1 className="text-3xl font-display font-bold text-foreground">Dashboard</h1>
          <p className="mt-1 text-muted-foreground">Resumen de tu negocio en tiempo real</p>
        </div>

        {isError && (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3">
            <XCircle className="h-5 w-5 text-destructive shrink-0" />
            <p className="text-sm text-destructive">Error al cargar datos del dashboard</p>
          </div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => <KpiSkeleton key={i} />)
          ) : (
            <>
              <KpiCard
                title="Ventas Hoy"
                value={formatCurrency(ventasHoy)}
                icon={DollarSign}
                onClick={() => navigate('/ventas')}
              />
              <KpiCard
                title="Ingresos del Mes"
                value={formatCurrency(ventasMes)}
                change={ventasMesCambio ?? undefined}
                changeLabel="vs mismo período mes anterior"
                note="Sin ventas en el mismo período del mes anterior"
                icon={ShoppingCart}
              />
              <KpiCard
                title="Ticket promedio"
                value={ticketMes === null ? "—" : formatCurrency(ticketMes)}
                detail={
                  ticketMes === null
                    ? "Sin ventas este mes"
                    : `${cantVentasMes} ${cantVentasMes === 1 ? "venta" : "ventas"} · ${clientesMes} ${clientesMes === 1 ? "cliente" : "clientes"}`
                }
                change={ticketCambio ?? undefined}
                changeLabel="vs mismo período mes anterior"
                note={ticketMes === null ? undefined : "Sin ventas en el mismo período del mes anterior"}
                icon={Package}
                variant="success"
              />
              <KpiCard
                title="Alertas de Stock"
                value={`${alertCount} items`}
                icon={AlertTriangle}
                variant={criticoCount > 0 ? "destructive" : alertCount > 0 ? "warning" : "default"}
                onClick={() => navigate('/stock?filtro=alerta')}
              />
            </>
          )}
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-xl border bg-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="font-display font-semibold text-card-foreground">
                  {productoFiltrado ? `Ventas de ${productoFiltrado.nombre}` : "Ventas"} — {ventasData?.titulo ?? "…"}
                </h3>
                {resumenVentas && (
                  <p className="text-xs text-muted-foreground">
                    Total: {formatCurrency(resumenVentas.total)} ·{" "}
                    {resumenVentas.unidades !== null && `${fmtUnidades(resumenVentas.unidades)} u · `}
                    {resumenVentas.cantidad}{" "}
                    {resumenVentas.cantidad === 1 ? "venta" : "ventas"} · vs período anterior:{" "}
                    {resumenVentas.variacion === null ? (
                      <span>sin ventas</span>
                    ) : (
                      <span className={resumenVentas.variacion >= 0 ? "text-success font-medium" : "text-destructive font-medium"}>
                        {resumenVentas.variacion >= 0 ? "+" : "−"}
                        {Math.abs(resumenVentas.variacion).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%
                      </span>
                    )}
                  </p>
                )}
                {productoFiltrado ? (
                  <button
                    type="button"
                    onClick={() => setProductoSel(null)}
                    className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/20 transition-colors"
                    title="Quitar filtro y ver todas las ventas"
                  >
                    Filtrando: {productoFiltrado.nombre}
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground/80">
                    Tocá un producto del Top para ver solo sus ventas
                  </p>
                )}
              </div>
              <Tabs value={periodo} onValueChange={(v) => setPeriodo(v as PeriodoDashboard)}>
                <TabsList>
                  {PERIODOS.map((p) => (
                    <TabsTrigger key={p.valor} value={p.valor} className="text-xs">
                      {p.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
            {loadVentas ? (
              <div className="h-[300px] flex items-center justify-center">
                <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
              </div>
            ) : (
              <ResponsiveContainer
                width="100%"
                height={300}
                className={fetchVentas ? "opacity-60 transition-opacity" : "transition-opacity"}
              >
                <BarChart data={serie}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(220,13%,91%)" vertical={false} />
                  <XAxis dataKey="etiqueta" stroke="hsl(220,10%,46%)" fontSize={12} interval="preserveStartEnd" minTickGap={8} />
                  <YAxis
                    stroke="hsl(220,10%,46%)"
                    fontSize={12}
                    tickFormatter={(v: number) => `$${(v / 1000).toLocaleString("es-AR", { maximumFractionDigits: 0 })}k`}
                  />
                  <Tooltip content={<VentasTooltip />} cursor={{ fill: "hsl(220,13%,91%)", opacity: 0.5 }} />
                  <Bar dataKey="total" radius={[4, 4, 0, 0]} maxBarSize={48}>
                    {serie.map((p) => (
                      // El intervalo en curso (hoy) va más claro: todavía no terminó
                      <Cell key={p.clave} fill="hsl(36,90%,50%)" fillOpacity={p.en_curso ? 0.45 : 1} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="rounded-xl border bg-card p-6">
            <h3 className="font-display font-semibold text-card-foreground">
              Top productos — {topData?.titulo ?? "…"}
            </h3>
            <p className="text-xs text-muted-foreground mb-4">
              Unidades vendidas y participación · variación vs período anterior.
              Tocá uno para filtrar el gráfico de ventas.
            </p>
            {isLoading ? (
              <div className="space-y-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="space-y-1.5">
                    <div className="h-4 rounded bg-muted animate-pulse" />
                    <div className="h-2 rounded-full bg-muted animate-pulse" />
                  </div>
                ))}
              </div>
            ) : !topData || topData.total_unidades === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">Sin ventas en el período</p>
            ) : (
              <div className="space-y-2">
                {topProducts.map((product, i) => (
                  <div
                    key={product.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={productoSel === product.id}
                    onClick={() => toggleProducto(product.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleProducto(product.id);
                      }
                    }}
                    className={cn(
                      "-mx-2 space-y-1.5 rounded-lg px-2 py-1.5 cursor-pointer transition-all",
                      "hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                      productoSel === product.id && "bg-primary/10 ring-1 ring-primary/40 hover:bg-primary/15",
                      productoSel !== null && productoSel !== product.id && "opacity-50"
                    )}
                  >
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-card-foreground font-medium truncate mr-2">{product.nombre}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-muted-foreground">
                          {fmtUnidades(product.unidades)} u · {Math.round(product.porcentaje)}%
                        </span>
                        <UiTooltip>
                          <TooltipTrigger asChild>
                            {product.variacion === null ? (
                              <span className="text-xs text-muted-foreground cursor-help">—</span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-0.5 text-xs font-medium cursor-help ${
                                  product.variacion >= 0 ? "text-success" : "text-destructive"
                                }`}
                              >
                                {product.variacion >= 0 ? (
                                  <ArrowUp className="h-3 w-3" />
                                ) : (
                                  <ArrowDown className="h-3 w-3" />
                                )}
                                {Math.abs(Math.round(product.variacion))}%
                              </span>
                            )}
                          </TooltipTrigger>
                          <TooltipContent>
                            {product.variacion === null
                              ? `Sin ventas en el período anterior (${periodoAnteriorTxt})`
                              : `vs período anterior (${periodoAnteriorTxt}): ${fmtUnidades(product.unidades_anterior)} u`}
                          </TooltipContent>
                        </UiTooltip>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-500"
                        style={{ width: `${product.porcentaje}%`, opacity: 1 - i * 0.15 }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  );
};

export default Dashboard;
