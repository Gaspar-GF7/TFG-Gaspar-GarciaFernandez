const BASE = '/api';

function getToken() {
  return localStorage.getItem('token');
}

// Se emite cuando una request autenticada vuelve con 401 (token expirado/invalidado),
// para que el AuthContext pueda cerrar la sesión y redirigir a /login.
export const AUTH_EXPIRED_EVENT = 'auth:expired';

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    // Solo forzamos el logout si la request iba autenticada: un 401 en /auth/login
    // es "credenciales incorrectas", no una sesión expirada.
    if (res.status === 401 && token) {
      localStorage.removeItem('token');
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
    }
    throw new Error(data.error ?? 'Error del servidor');
  }
  return data as T;
}

// ── Tipos ─────────────────────────────────────────────────────────────────────

export interface User {
  id: number;
  nombre: string;
  email: string;
  rol: 'administrador' | 'operador' | 'administracion';
}

/** Usuario tal como lo lista la sección Usuarios (incluye si está activo) */
export interface Usuario extends User {
  activo: boolean;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface ItemInventario {
  id: number;
  nombre: string;
  descripcion: string | null;
  categoria: string | null;
  unidad_medida: string | null;
  stock_actual: number;
  punto_reorden: number;
  precio_lista: number | null;  // solo productos terminados (llega como texto desde DECIMAL)
}

export interface MovimientoStock {
  id: number;
  item_id: number;
  usuario_id: number;
  tipo: 'entrada' | 'salida';
  cantidad: number;
  fecha: string;
  observacion: string | null;
  item_nombre: string;
  usuario_nombre: string;
}

export interface Venta {
  id: number;
  cliente_id: number;
  usuario_id: number;
  fecha: string;
  total_monto: number;
  cliente_nombre: string;
  usuario_nombre: string;
}

export interface VentaDetalleItem {
  id: number;
  venta_id: number;
  item_id: number;
  cantidad: number;
  precio_unitario: number;
  item_nombre: string;
  unidad_medida: string | null;
}

export interface VentaConDetalle extends Venta {
  detalles: VentaDetalleItem[];
}

export interface DetalleVenta {
  id: number;
  venta_id: number;
  cantidad: number;
  precio_unitario: number;
  fecha: string;
  cliente_nombre: string;
  item_nombre: string;
  unidad_medida: string | null;
}

export interface Cliente {
  id: number;
  nombre: string;
  email: string | null;
  telefono: string | null;
  direccion: string | null;
}

export interface Proveedor {
  id: number;
  nombre: string;
  email: string | null;
  telefono: string | null;
  condicion_pago: string | null;
}

export interface CuentaMovimientoRaw {
  id: number;
  cliente_id?: number;
  proveedor_id?: number;
  tipo: 'factura' | 'pago';
  monto: number;
  saldo_actual: number;
  fecha: string;
  vencimiento: string | null;
  observacion: string | null;
  cliente_nombre?: string;
  proveedor_nombre?: string;
}

export interface CuentaMovimiento extends CuentaMovimientoRaw {
  entidad_id: number;
  entidad_nombre: string;
  debe: number;
  haber: number;
}

export interface VentasMes {
  mes: string;        // 'YYYY-MM' en hora argentina, ya armado por el backend
  total: number;
  cantidad: number;
  en_curso: boolean;
}

export interface AgingBucket {
  clave: 'al_dia' | 'vence_pronto' | 'vencido_30' | 'vencido_60' | 'vencido_mas_60' | 'saldo_a_favor';
  label: string;
  monto: number;      // saldo pendiente (no monto facturado)
  facturas: number;
}

export interface CuentasClientesResumen {
  saldo_total: number;
  clientes: { id: number; nombre: string; saldo: number }[];
  /** Cuentas de clientes con saldo pendiente y cuántas tienen alguna factura vencida */
  cuentas: { con_saldo: number; vencidas: number };
  aging: AgingBucket[];
}

export type PeriodoDashboard = 'semanal' | 'mensual' | 'trimestral' | 'anual';

export interface TopProductos {
  periodo: PeriodoDashboard;
  titulo: string;                 // "últimos 7 días", etc.
  desde: string;                  // 'YYYY-MM-DD' (día argentino)
  hasta: string;
  desde_anterior: string;
  hasta_anterior: string;
  total_unidades: number;
  productos: {
    id: number;
    nombre: string;
    unidad_medida: string | null;
    unidades: number;
    unidades_anterior: number;
    porcentaje: number;
    variacion: number | null;     // null = sin ventas en el período anterior
  }[];
}

export interface VentasPeriodo {
  periodo: PeriodoDashboard;
  titulo: string;                 // "últimos 7 días", etc.
  producto: { id: number; nombre: string } | null;  // null = todas las ventas
  serie: {
    clave: string;                // 'YYYY-MM-DD': primer día del intervalo
    etiqueta: string;             // eje X: "Sáb 05/12", "05/12", "Sem 30/11", "dic 26"
    detalle: string;              // tooltip: "sábado 5 de diciembre de 2026", etc.
    total: number;                // con producto: solo lo facturado de ese producto
    cantidad: number;             // ventas (con producto: ventas que lo incluyeron)
    unidades: number | null;      // solo con producto
    en_curso: boolean;            // el intervalo incluye hoy (todavía no terminó)
  }[];
  resumen: {
    total: number;
    cantidad: number;
    total_anterior: number;
    cantidad_anterior: number;
    unidades: number | null;      // solo con producto
    variacion: number | null;     // null = sin ventas en el período anterior
    desde: string;
    hasta: string;
    desde_anterior: string;
    hasta_anterior: string;
  };
}

export interface ResumenPeriodo {
  desde: string;      // 'YYYY-MM-DD' (día argentino)
  hasta: string;
  total: number;
  cantidad: number;   // cantidad de ventas
  clientes: number;   // clientes distintos que compraron
  ticket_promedio: number | null;  // total / cantidad; null si no hubo ventas
}

export interface ResumenMes {
  hoy: { total: number; cantidad: number };
  actual: ResumenPeriodo;     // del 1 a hoy
  anterior: ResumenPeriodo;   // del 1 al mismo día del mes anterior
  variacion_total: number | null;
  variacion_ticket: number | null;  // null si alguno de los dos períodos no tuvo ventas
}

// ── Helper: calcular estado de stock ─────────────────────────────────────────

export function calcEstado(stock: number, minimo: number): 'ok' | 'bajo' | 'critico' {
  if (stock > minimo) return 'ok';
  if (minimo > 0 && stock > minimo * 0.5) return 'bajo';
  return 'critico';
}

// ── Transformaciones Debe/Haber ───────────────────────────────────────────────

function toClienteMovimiento(raw: CuentaMovimientoRaw): CuentaMovimiento {
  return {
    ...raw,
    entidad_id: raw.cliente_id!,
    entidad_nombre: raw.cliente_nombre ?? '',
    debe: raw.tipo === 'factura' ? Number(raw.monto) : 0,
    haber: raw.tipo === 'pago' ? Number(raw.monto) : 0,
  };
}

function toProveedorMovimiento(raw: CuentaMovimientoRaw): CuentaMovimiento {
  return {
    ...raw,
    entidad_id: raw.proveedor_id!,
    entidad_nombre: raw.proveedor_nombre ?? '',
    debe: raw.tipo === 'pago' ? Number(raw.monto) : 0,
    haber: raw.tipo === 'factura' ? Number(raw.monto) : 0,
  };
}

// ── API client ────────────────────────────────────────────────────────────────

export const api = {
  auth: {
    login: (email: string, password: string) =>
      request<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    me: () => request<User>('/auth/me'),
  },

  inventario: {
    getAll: (params?: { categoria?: string; search?: string; bajo_stock?: boolean }) => {
      const qs = new URLSearchParams();
      if (params?.categoria) qs.set('categoria', params.categoria);
      if (params?.search) qs.set('search', params.search);
      if (params?.bajo_stock) qs.set('bajo_stock', '1');
      const q = qs.toString();
      return request<ItemInventario[]>(`/inventario${q ? `?${q}` : ''}`);
    },
    /** Cambia solo el stock mínimo (punto de reorden) de un ítem */
    actualizarMinimo: (id: number, punto_reorden: number) =>
      request<ItemInventario>(`/inventario/${id}/punto-reorden`, {
        method: 'PATCH',
        body: JSON.stringify({ punto_reorden }),
      }),
  },

  movimientos: {
    getAll: (params?: { item_id?: number; tipo?: string; desde?: string; hasta?: string }) => {
      const qs = new URLSearchParams();
      if (params?.item_id) qs.set('item_id', String(params.item_id));
      if (params?.tipo) qs.set('tipo', params.tipo);
      if (params?.desde) qs.set('desde', params.desde);
      if (params?.hasta) qs.set('hasta', params.hasta);
      const q = qs.toString();
      return request<MovimientoStock[]>(`/movimientos${q ? `?${q}` : ''}`);
    },
    create: (body: {
      item_id: number;
      tipo: 'entrada' | 'salida';
      cantidad: number;
      fecha?: string;
      observacion?: string;
    }) => request<MovimientoStock & { stock_nuevo: number }>('/movimientos', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  },

  ventas: {
    getAll: (params?: { cliente_id?: number; desde?: string; hasta?: string }) => {
      const qs = new URLSearchParams();
      if (params?.cliente_id) qs.set('cliente_id', String(params.cliente_id));
      if (params?.desde) qs.set('desde', params.desde);
      if (params?.hasta) qs.set('hasta', params.hasta);
      const q = qs.toString();
      return request<Venta[]>(`/ventas${q ? `?${q}` : ''}`);
    },
    getById: (id: number) => request<VentaConDetalle>(`/ventas/${id}`),
    getDetalles: () => request<DetalleVenta[]>('/ventas/detalles'),
    create: (body: {
      cliente_id: number;
      items: { item_id: number; cantidad: number; precio_unitario: number }[];
    }) => request<VentaConDetalle>('/ventas', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  },

  clientes: {
    getAll: (params?: { search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      const q = qs.toString();
      return request<Cliente[]>(`/clientes${q ? `?${q}` : ''}`);
    },
    create: (body: {
      nombre: string;
      email?: string;
      telefono?: string;
      direccion?: string;
    }) => request<Cliente>('/clientes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  },

  proveedores: {
    getAll: (params?: { search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      const q = qs.toString();
      return request<Proveedor[]>(`/proveedores${q ? `?${q}` : ''}`);
    },
    create: (body: {
      nombre: string;
      email?: string;
      telefono?: string;
      condicion_pago?: string;
    }) => request<Proveedor>('/proveedores', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  },

  dashboard: {
    ventasPorMes: (meses = 4) =>
      request<VentasMes[]>(`/dashboard/ventas-por-mes?meses=${meses}`),
    cuentasClientes: () => request<CuentasClientesResumen>('/dashboard/cuentas-clientes'),
    resumenMes: () => request<ResumenMes>('/dashboard/resumen-mes'),
    ventas: (periodo: PeriodoDashboard, productoId: number | null = null) =>
      request<VentasPeriodo>(
        `/dashboard/ventas?periodo=${periodo}${productoId !== null ? `&producto=${productoId}` : ""}`
      ),
    topProductos: (periodo: PeriodoDashboard) =>
      request<TopProductos>(`/dashboard/top-productos?periodo=${periodo}`),
  },

  cuentas: {
    getClientes: async (): Promise<CuentaMovimiento[]> => {
      const raw = await request<CuentaMovimientoRaw[]>('/cuentas/clientes');
      return raw.map(toClienteMovimiento);
    },
    getProveedores: async (): Promise<CuentaMovimiento[]> => {
      const raw = await request<CuentaMovimientoRaw[]>('/cuentas/proveedores');
      return raw.map(toProveedorMovimiento);
    },
    postCliente: (body: {
      cliente_id: number;
      tipo: 'factura' | 'pago';
      monto: number;
      vencimiento?: string;
      observacion?: string;
    }) => request<CuentaMovimientoRaw>('/cuentas/clientes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    postProveedor: (body: {
      proveedor_id: number;
      tipo: 'factura' | 'pago';
      monto: number;
      vencimiento?: string;
      observacion?: string;
    }) => request<CuentaMovimientoRaw>('/cuentas/proveedores', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  },

  // ABM de usuarios (solo administrador). La baja es lógica: se desactiva, no se borra.
  usuarios: {
    getAll: () => request<Usuario[]>('/usuarios'),
    create: (body: { nombre: string; email: string; password: string; rol: User['rol'] }) =>
      request<Usuario>('/usuarios', { method: 'POST', body: JSON.stringify(body) }),
    update: (id: number, body: { nombre: string; email: string; rol: User['rol'] }) =>
      request<Usuario>(`/usuarios/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    setActivo: (id: number, activo: boolean) =>
      request<Usuario>(`/usuarios/${id}/activo`, { method: 'PATCH', body: JSON.stringify({ activo }) }),
  },
};
