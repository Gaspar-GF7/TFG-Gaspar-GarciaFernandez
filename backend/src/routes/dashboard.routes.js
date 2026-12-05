const router = require('express').Router();
const pool   = require('../config/db');
const auth   = require('../middleware/auth');
const roles  = require('../middleware/roles');

const todosRoles = [auth, roles('administrador', 'operador', 'administracion')];

// Zona horaria del negocio. Las columnas TIMESTAMP guardan hora UTC, así que para
// agrupar por día/mes "argentino" se convierte: (fecha AT TIME ZONE 'UTC') AT TIME ZONE TZ.
const TZ = 'America/Argentina/Buenos_Aires';

// Fecha de una venta (TIMESTAMP en UTC) llevada al día argentino
const FECHA_VENTA_AR = `((v.fecha AT TIME ZONE 'UTC') AT TIME ZONE '${TZ}')`;

// ── Períodos del Dashboard ────────────────────────────────────────────────────
// Rango [desde, hasta) en días argentinos. "hasta" es mañana, así que incluye hoy.
// El período anterior tiene la misma duración y termina donde empieza el actual.
// Son expresiones SQL fijas (no vienen del usuario): el parámetro se valida contra estas claves.
const HOY_AR = `(now() AT TIME ZONE '${TZ}')::date`;

// Nombres en castellano armados en SQL (to_char 'Dy'/'Mon' depende del idioma del servidor).
// "b" es el primer día del intervalo (día, semana o mes) en la serie del gráfico.
const DIA_CORTO  = `(ARRAY['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'])[extract(dow FROM b)::int + 1]`;
const DIA_LARGO  = `(ARRAY['domingo','lunes','martes','miércoles','jueves','viernes','sábado'])[extract(dow FROM b)::int + 1]`;
const MES_CORTO  = `(ARRAY['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month FROM b)::int]`;
const MES_LARGO  = `(ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month FROM b)::int]`;
const FECHA_LARGA = `${DIA_LARGO} || ' ' || extract(day FROM b)::int || ' de ' || ${MES_LARGO} || ' de ' || extract(year FROM b)::int`;

const PERIODOS = {
  semanal: {
    titulo: 'últimos 7 días', desde: `${HOY_AR} - 6`, paso: '1 day',
    etiqueta: `${DIA_CORTO} || ' ' || to_char(b, 'DD/MM')`,             // "Sáb 05/12"
    detalle: FECHA_LARGA,                                                 // "sábado 5 de diciembre de 2026"
  },
  mensual: {
    titulo: 'últimos 30 días', desde: `${HOY_AR} - 29`, paso: '1 day',
    etiqueta: `to_char(b, 'DD/MM')`,                                      // "05/12"
    detalle: FECHA_LARGA,
  },
  // Semanas completas de lunes a domingo, desde la semana de hace 3 meses
  trimestral: {
    titulo: 'últimos 3 meses', desde: `date_trunc('week', ${HOY_AR} - interval '3 months')::date`, paso: '1 week',
    etiqueta: `'Sem ' || to_char(b, 'DD/MM')`,                            // "Sem 30/11"
    detalle: `'Semana del ' || to_char(b, 'DD/MM') || ' al ' || to_char(b + 6, 'DD/MM/YYYY')`,
  },
  // Meses completos: el actual y los 11 anteriores
  anual: {
    titulo: 'últimos 12 meses', desde: `date_trunc('month', ${HOY_AR} - interval '11 months')::date`, paso: '1 month',
    etiqueta: `${MES_CORTO} || ' ' || to_char(b, 'YY')`,                  // "dic 26"
    detalle: `${MES_LARGO} || ' de ' || extract(year FROM b)::int`,       // "diciembre de 2026"
  },
};

function validarPeriodo(req, res) {
  const periodo = req.query.periodo ?? 'semanal';
  if (!Object.prototype.hasOwnProperty.call(PERIODOS, periodo)) {
    res.status(400).json({ error: `periodo inválido. Valores posibles: ${Object.keys(PERIODOS).join(', ')}` });
    return null;
  }
  return periodo;
}

// CTE "rango" con desde/hasta del período actual y del anterior (fechas argentinas)
function cteRango(periodo) {
  return `rango AS (
    SELECT d.desde, d.hasta,
           d.desde - (d.hasta - d.desde) AS desde_ant,
           d.desde                       AS hasta_ant
    FROM (SELECT (${PERIODOS[periodo].desde})::date AS desde, ${HOY_AR} + 1 AS hasta) d
  )`;
}

// GET /api/dashboard/ventas?periodo=semanal|mensual|trimestral|anual
// Serie del gráfico de ventas: un punto por día, semana o mes según el período, con 0 en
// los intervalos sin ventas (generate_series). Las etiquetas llegan armadas como texto,
// así el front no parsea fechas. Incluye el resumen del período y la variación contra
// el período anterior de igual duración.
//
// Filtro opcional ?producto=<id> (filtrado cruzado desde Top productos): suma solo las
// líneas de detalle_venta de ese producto (cantidad × precio_unitario), no el total de
// la venta, porque una venta puede incluir varias papas. "cantidad" pasa a ser la
// cantidad de ventas que incluyeron ese producto, y se agregan las unidades vendidas.
router.get('/ventas', ...todosRoles, async (req, res) => {
  const periodo = validarPeriodo(req, res);
  if (!periodo) return;
  const p = PERIODOS[periodo];

  let producto = null;
  if (req.query.producto !== undefined && req.query.producto !== '') {
    if (!/^\d+$/.test(req.query.producto)) {
      return res.status(400).json({ error: 'producto debe ser un id numérico' });
    }
    const { rows } = await pool.query(
      `SELECT id, nombre FROM item_inventario
       WHERE id = $1 AND lower(categoria) = 'producto terminado'`,
      [Number(req.query.producto)]
    ).catch(() => ({ rows: [] }));
    if (!rows[0]) return res.status(404).json({ error: 'Producto terminado no encontrado' });
    producto = rows[0];
  }
  const params = [producto ? producto.id : null];

  try {
    // Una fila por venta: monto = total de la venta, o solo lo del producto si hay filtro
    const cte = `WITH ${cteRango(periodo)},
       ventas_ar AS (
         SELECT ${FECHA_VENTA_AR}::date AS dia,
                CASE WHEN $1::int IS NULL THEN v.total_monto ELSE d.monto END AS total_monto,
                CASE WHEN $1::int IS NULL THEN NULL ELSE d.unidades END       AS unidades
         FROM venta v
         CROSS JOIN rango r
         LEFT JOIN LATERAL (
           SELECT SUM(dv.cantidad * dv.precio_unitario) AS monto, SUM(dv.cantidad) AS unidades
           FROM detalle_venta dv
           WHERE dv.venta_id = v.id AND dv.item_id = $1::int
         ) d ON true
         WHERE ${FECHA_VENTA_AR}::date >= r.desde_ant AND ${FECHA_VENTA_AR}::date < r.hasta
           AND ($1::int IS NULL OR d.unidades IS NOT NULL)
       )`;

    // Un intervalo por fila: "b" = primer día, "fin" = primer día del siguiente (exclusivo)
    const serie = await pool.query(
      `${cte},
       serie AS (
         SELECT g::date AS b, (g + interval '${p.paso}')::date AS fin
         FROM rango r, generate_series(r.desde, r.hasta - 1, interval '${p.paso}') AS g
       ),
       sumas AS (
         SELECT s.b, s.fin,
                COALESCE(SUM(v.total_monto), 0)::float8 AS total,
                COUNT(v.total_monto)::int               AS cantidad,
                CASE WHEN $1::int IS NULL THEN NULL
                     ELSE COALESCE(SUM(v.unidades), 0)::float8 END AS unidades
         FROM serie s
         LEFT JOIN ventas_ar v ON v.dia >= s.b AND v.dia < s.fin
         GROUP BY s.b, s.fin
       )
       SELECT to_char(b, 'YYYY-MM-DD') AS clave,
              ${p.etiqueta}            AS etiqueta,
              ${p.detalle}             AS detalle,
              total, cantidad, unidades,
              (${HOY_AR} >= b AND ${HOY_AR} < fin) AS en_curso
       FROM sumas
       ORDER BY b`,
      params
    );

    const resumen = await pool.query(
      `${cte}
       SELECT COALESCE(SUM(v.total_monto) FILTER (WHERE v.dia >= r.desde), 0)::float8 AS total,
              COUNT(v.total_monto) FILTER (WHERE v.dia >= r.desde)::int              AS cantidad,
              COALESCE(SUM(v.total_monto) FILTER (WHERE v.dia < r.hasta_ant), 0)::float8 AS total_anterior,
              COUNT(v.total_monto) FILTER (WHERE v.dia < r.hasta_ant)::int           AS cantidad_anterior,
              CASE WHEN $1::int IS NULL THEN NULL
                   ELSE COALESCE(SUM(v.unidades) FILTER (WHERE v.dia >= r.desde), 0)::float8 END AS unidades,
              to_char(r.desde, 'YYYY-MM-DD')         AS desde,
              to_char(r.hasta - 1, 'YYYY-MM-DD')     AS hasta,
              to_char(r.desde_ant, 'YYYY-MM-DD')     AS desde_anterior,
              to_char(r.hasta_ant - 1, 'YYYY-MM-DD') AS hasta_anterior
       FROM rango r LEFT JOIN ventas_ar v ON true
       GROUP BY r.desde, r.hasta, r.desde_ant, r.hasta_ant`,
      params
    );
    const r = resumen.rows[0];

    res.json({
      periodo,
      titulo: p.titulo,
      producto,   // null = todas las ventas
      serie: serie.rows,
      resumen: {
        ...r,
        // null = no hubo ventas en el período anterior (no se puede calcular un %)
        variacion: r.total_anterior > 0 ? ((r.total - r.total_anterior) / r.total_anterior) * 100 : null,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/dashboard/top-productos?periodo=semanal|mensual|trimestral|anual
// Unidades vendidas por producto terminado en el período, desde detalle_venta (las ventas
// reales), con su participación y la variación contra el período anterior de igual duración.
router.get('/top-productos', ...todosRoles, async (req, res) => {
  const periodo = validarPeriodo(req, res);
  if (!periodo) return;

  try {
    const { rows } = await pool.query(
      `WITH ${cteRango(periodo)},
       vendidas AS (
         SELECT dv.item_id,
                SUM(dv.cantidad) FILTER (WHERE ${FECHA_VENTA_AR}::date >= r.desde     AND ${FECHA_VENTA_AR}::date < r.hasta)     AS actual,
                SUM(dv.cantidad) FILTER (WHERE ${FECHA_VENTA_AR}::date >= r.desde_ant AND ${FECHA_VENTA_AR}::date < r.hasta_ant) AS anterior
         FROM detalle_venta dv
         JOIN venta v ON v.id = dv.venta_id
         CROSS JOIN rango r
         WHERE ${FECHA_VENTA_AR}::date >= r.desde_ant AND ${FECHA_VENTA_AR}::date < r.hasta
         GROUP BY dv.item_id
       )
       SELECT i.id, i.nombre, i.unidad_medida,
              COALESCE(s.actual, 0)::float8   AS unidades,
              COALESCE(s.anterior, 0)::float8 AS unidades_anterior,
              to_char(r.desde, 'YYYY-MM-DD')        AS desde,
              to_char(r.hasta - 1, 'YYYY-MM-DD')    AS hasta,
              to_char(r.desde_ant, 'YYYY-MM-DD')    AS desde_anterior,
              to_char(r.hasta_ant - 1, 'YYYY-MM-DD') AS hasta_anterior
       FROM item_inventario i
       CROSS JOIN rango r
       LEFT JOIN vendidas s ON s.item_id = i.id
       WHERE lower(i.categoria) = 'producto terminado'
       ORDER BY unidades DESC, i.nombre`,
    );

    const total = rows.reduce((s, r) => s + r.unidades, 0);
    const productos = rows.map((r) => ({
      id: r.id,
      nombre: r.nombre,
      unidad_medida: r.unidad_medida,
      unidades: r.unidades,
      unidades_anterior: r.unidades_anterior,
      porcentaje: total > 0 ? (r.unidades / total) * 100 : 0,
      // null = no hubo ventas en el período anterior (no se puede calcular un %)
      variacion: r.unidades_anterior > 0 ? ((r.unidades - r.unidades_anterior) / r.unidades_anterior) * 100 : null,
    }));

    res.json({
      periodo,
      titulo: PERIODOS[periodo].titulo,
      desde: rows[0]?.desde ?? null,
      hasta: rows[0]?.hasta ?? null,
      desde_anterior: rows[0]?.desde_anterior ?? null,
      hasta_anterior: rows[0]?.hasta_anterior ?? null,
      total_unidades: total,
      productos,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/dashboard/resumen-mes
// KPIs del Dashboard comparando "mismo período contra mismo período":
//   mes actual:   del día 1 a hoy (día N)
//   mes anterior: del día 1 al día N (o hasta su último día, si tiene menos de N días)
// También devuelve las ventas de hoy. Todo en días argentinos.
router.get('/resumen-mes', ...todosRoles, async (req, res) => {
  try {
    const { rows: [r] } = await pool.query(
      `WITH rango AS (
         SELECT h.d AS hoy,
                date_trunc('month', h.d)::date                           AS ini_act,
                h.d + 1                                                  AS fin_act,
                (date_trunc('month', h.d) - interval '1 month')::date    AS ini_ant,
                -- día 1 + N días, sin pasarse del fin del mes anterior (exclusivo)
                LEAST(
                  (date_trunc('month', h.d) - interval '1 month')::date + (h.d - date_trunc('month', h.d)::date + 1),
                  date_trunc('month', h.d)::date
                )                                                        AS fin_ant
         FROM (SELECT ${HOY_AR} AS d) h
       ),
       ventas_ar AS (
         SELECT ${FECHA_VENTA_AR}::date AS dia, v.total_monto, v.cliente_id FROM venta v
       )
       SELECT to_char(r.ini_act, 'YYYY-MM-DD')     AS desde,
              to_char(r.fin_act - 1, 'YYYY-MM-DD') AS hasta,
              to_char(r.ini_ant, 'YYYY-MM-DD')     AS desde_anterior,
              to_char(r.fin_ant - 1, 'YYYY-MM-DD') AS hasta_anterior,
              COALESCE(SUM(v.total_monto) FILTER (WHERE v.dia = r.hoy), 0)::float8                             AS hoy_total,
              COUNT(*)                    FILTER (WHERE v.dia = r.hoy)::int                                    AS hoy_cantidad,
              COALESCE(SUM(v.total_monto) FILTER (WHERE v.dia >= r.ini_act AND v.dia < r.fin_act), 0)::float8 AS total,
              COUNT(*)                    FILTER (WHERE v.dia >= r.ini_act AND v.dia < r.fin_act)::int         AS cantidad,
              COUNT(DISTINCT v.cliente_id) FILTER (WHERE v.dia >= r.ini_act AND v.dia < r.fin_act)::int        AS clientes,
              COALESCE(SUM(v.total_monto) FILTER (WHERE v.dia >= r.ini_ant AND v.dia < r.fin_ant), 0)::float8 AS total_anterior,
              COUNT(*)                    FILTER (WHERE v.dia >= r.ini_ant AND v.dia < r.fin_ant)::int         AS cantidad_anterior,
              COUNT(DISTINCT v.cliente_id) FILTER (WHERE v.dia >= r.ini_ant AND v.dia < r.fin_ant)::int        AS clientes_anterior
       FROM rango r
       LEFT JOIN ventas_ar v ON v.dia >= r.ini_ant AND v.dia < r.fin_act
       GROUP BY r.ini_act, r.fin_act, r.ini_ant, r.fin_ant`
    );

    // null = el período anterior no tuvo ventas (no hay % posible)
    const variacion = r.total_anterior > 0 ? ((r.total - r.total_anterior) / r.total_anterior) * 100 : null;

    // Ticket promedio = ingresos / cantidad de ventas. null si no hubo ventas (no se divide por 0)
    const ticket          = r.cantidad > 0 ? r.total / r.cantidad : null;
    const ticketAnterior  = r.cantidad_anterior > 0 ? r.total_anterior / r.cantidad_anterior : null;
    const variacionTicket = ticket !== null && ticketAnterior !== null
      ? ((ticket - ticketAnterior) / ticketAnterior) * 100
      : null;

    res.json({
      hoy: { total: r.hoy_total, cantidad: r.hoy_cantidad },
      actual: {
        desde: r.desde, hasta: r.hasta, total: r.total, cantidad: r.cantidad, clientes: r.clientes,
        ticket_promedio: ticket,
      },
      anterior: {
        desde: r.desde_anterior, hasta: r.hasta_anterior,
        total: r.total_anterior, cantidad: r.cantidad_anterior, clientes: r.clientes_anterior,
        ticket_promedio: ticketAnterior,
      },
      variacion_total: variacion,
      variacion_ticket: variacionTicket,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/dashboard/ventas-por-mes?meses=4
// Devuelve los últimos N meses (incluye el actual), con 0 en los meses sin ventas.
// El mes viaja como texto 'YYYY-MM' para que el front no tenga que parsear fechas.
router.get('/ventas-por-mes', ...todosRoles, async (req, res) => {
  const meses = req.query.meses === undefined ? 4 : Number(req.query.meses);
  if (!Number.isInteger(meses) || meses < 1 || meses > 24) {
    return res.status(400).json({ error: 'meses debe ser un entero entre 1 y 24' });
  }

  try {
    const { rows } = await pool.query(
      `WITH meses AS (
         SELECT generate_series(
                  date_trunc('month', now() AT TIME ZONE $2) - make_interval(months => $1 - 1),
                  date_trunc('month', now() AT TIME ZONE $2),
                  interval '1 month'
                ) AS mes
       ),
       ventas_local AS (
         SELECT date_trunc('month', (fecha AT TIME ZONE 'UTC') AT TIME ZONE $2) AS mes,
                total_monto
         FROM venta
       )
       SELECT to_char(m.mes, 'YYYY-MM')                            AS mes,
              COALESCE(SUM(v.total_monto), 0)::float8              AS total,
              COUNT(v.total_monto)::int                            AS cantidad,
              m.mes = date_trunc('month', now() AT TIME ZONE $2)   AS en_curso
       FROM meses m
       LEFT JOIN ventas_local v ON v.mes = m.mes
       GROUP BY m.mes
       ORDER BY m.mes`,
      [meses, TZ]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// ── Cuentas por cobrar ────────────────────────────────────────────────────────

// Saldo actual de cada cliente: el saldo_actual de su último movimiento
// (el mismo criterio que usa la pantalla de Cuentas corrientes).
const SQL_SALDOS_CLIENTES = `
  SELECT c.id, c.nombre, COALESCE(u.saldo_actual, 0)::float8 AS saldo
  FROM cliente c
  LEFT JOIN LATERAL (
    SELECT saldo_actual FROM cuenta_corriente_cliente x
    WHERE x.cliente_id = c.id
    ORDER BY x.fecha DESC, x.id DESC
    LIMIT 1
  ) u ON true
  ORDER BY saldo DESC, c.nombre`;

// Aging sobre SALDO PENDIENTE, no sobre el monto facturado.
// Los pagos se imputan a las facturas más viejas primero (FIFO): para cada factura,
//   pendiente = monto − lo que los pagos del cliente cubren después de saldar las anteriores.
// Buckets excluyentes según días hasta el vencimiento (hoy en hora argentina).
// Si un cliente pagó de más, la diferencia va a "Saldo a favor" (negativo) para que
// la suma de los buckets siga siendo igual al saldo total.
// CTEs compartidas: "hoy" y el saldo pendiente de cada factura después de imputar los
// pagos FIFO. Las usan el aging y el conteo de cuentas vencidas, así ambos coinciden.
const CTE_PENDIENTES = `
  WITH hoy AS (SELECT (now() AT TIME ZONE $1)::date AS d),
  pagos AS (
    SELECT cliente_id, SUM(monto) AS total
    FROM cuenta_corriente_cliente WHERE tipo = 'pago'
    GROUP BY cliente_id
  ),
  facturas AS (
    SELECT f.cliente_id, f.monto, f.vencimiento,
           SUM(f.monto) OVER (PARTITION BY f.cliente_id ORDER BY f.fecha, f.id) - f.monto AS acum_previo
    FROM cuenta_corriente_cliente f WHERE f.tipo = 'factura'
  ),
  pendientes AS (
    SELECT f.cliente_id, f.vencimiento,
           GREATEST(0, LEAST(f.monto, f.acum_previo + f.monto - COALESCE(p.total, 0))) AS pendiente
    FROM facturas f LEFT JOIN pagos p ON p.cliente_id = f.cliente_id
  )`;

// Riesgo de mora por CUENTAS: de los clientes que hoy deben algo, cuántos tienen al
// menos una factura con saldo pendiente y vencimiento anterior a hoy.
const SQL_CUENTAS_VENCIDAS = `
  ${CTE_PENDIENTES}
  SELECT COUNT(DISTINCT p.cliente_id)::int                                   AS con_saldo,
         COUNT(DISTINCT p.cliente_id) FILTER (WHERE p.vencimiento < h.d)::int AS vencidas
  FROM pendientes p CROSS JOIN hoy h
  WHERE p.pendiente > 0`;

const SQL_AGING_CLIENTES = `
  ${CTE_PENDIENTES},
  saldo_a_favor AS (
    SELECT LEAST(0, COALESCE(SUM(f.monto), 0) - COALESCE(MAX(p.total), 0)) AS monto
    FROM cliente c
    LEFT JOIN cuenta_corriente_cliente f ON f.cliente_id = c.id AND f.tipo = 'factura'
    LEFT JOIN pagos p ON p.cliente_id = c.id
    GROUP BY c.id
  ),
  clasificadas AS (
    SELECT CASE
             WHEN p.vencimiento IS NULL OR p.vencimiento - h.d > 7 THEN 'al_dia'
             WHEN p.vencimiento - h.d >= 0   THEN 'vence_pronto'
             WHEN p.vencimiento - h.d >= -30 THEN 'vencido_30'
             WHEN p.vencimiento - h.d >= -60 THEN 'vencido_60'
             ELSE 'vencido_mas_60'
           END AS clave,
           p.pendiente AS monto
    FROM pendientes p CROSS JOIN hoy h
    WHERE p.pendiente > 0
    UNION ALL
    SELECT 'saldo_a_favor', monto FROM saldo_a_favor WHERE monto < 0
  )
  SELECT b.clave, b.label,
         COALESCE(SUM(c.monto), 0)::float8 AS monto,
         COUNT(c.monto)::int               AS facturas
  FROM (VALUES
          (1, 'al_dia',         'Al día'),
          (2, 'vence_pronto',   'Vence en ≤ 7 días'),
          (3, 'vencido_30',     'Vencido 1–30 días'),
          (4, 'vencido_60',     'Vencido 31–60 días'),
          (5, 'vencido_mas_60', 'Vencido +60 días'),
          (6, 'saldo_a_favor',  'Saldo a favor')
       ) AS b(orden, clave, label)
  LEFT JOIN clasificadas c ON c.clave = b.clave
  GROUP BY b.orden, b.clave, b.label
  ORDER BY b.orden`;

// GET /api/dashboard/cuentas-clientes
// Saldo total, saldo por cliente y aging. Todo sale de la misma base de cálculo,
// así que la suma de los buckets del aging es igual al saldo total.
router.get('/cuentas-clientes', ...todosRoles, async (req, res) => {
  try {
    const [{ rows: clientes }, { rows: aging }, { rows: [cuentas] }] = await Promise.all([
      pool.query(SQL_SALDOS_CLIENTES),
      pool.query(SQL_AGING_CLIENTES, [TZ]),
      pool.query(SQL_CUENTAS_VENCIDAS, [TZ]),
    ]);
    const saldo_total = clientes.reduce((s, c) => s + c.saldo, 0);
    res.json({
      saldo_total: Math.round(saldo_total * 100) / 100,
      clientes,
      // Riesgo de mora = vencidas / con_saldo (en cuentas de clientes, no en facturas)
      cuentas: cuentas,
      // "Saldo a favor" solo se informa si existe
      aging: aging.filter((b) => b.clave !== 'saldo_a_favor' || b.monto !== 0),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

module.exports = router;
