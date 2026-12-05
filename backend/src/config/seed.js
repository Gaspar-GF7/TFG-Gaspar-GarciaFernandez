require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./db');
const { SALT_ROUNDS } = require('../utils/passwordPolicy');

// ═════════════════════════════════════════════════════════════════════════════
// Seed de datos de prueba — Crunch Snacks
//
// Genera la historia del año en curso (del 1 de enero hasta hoy) simulando la operación día por día, con
// el MISMO flujo que usa la aplicación:
//   venta → detalle_venta + salida de stock "Venta #N" + factura en la cuenta del cliente
//   pagos de clientes → imputados en su cuenta corriente
//   producción semanal → entrada de producto terminado + consumo de insumos
//   compras de insumos → entrada de stock + factura del proveedor (+ pago al vencer)
//
// Reglas de coherencia:
//   • Cada producto tiene un precio de lista fijo; el precio cobrado tiene como mucho
//     un 10 % de descuento por volumen (nunca más caro que la lista).
//   • stock_actual de cada ítem = Σ entradas − Σ salidas de sus movimientos.
//   • Saldos de cuenta corriente = Σ facturas − Σ pagos, en orden cronológico.
//   • Fechas: las columnas TIMESTAMP guardan hora UTC (como now() en la base);
//     el negocio opera de 9 a 18 h de Argentina (UTC−3).
//   • Generador pseudoaleatorio con semilla fija: cada corrida (el mismo día) da lo mismo.
// ═════════════════════════════════════════════════════════════════════════════

const OFFSET_AR_HORAS = 3; // Argentina = UTC−3, sin horario de verano
const DIAS_VENCIMIENTO_FACTURA = 30; // igual que POST /ventas

// ── Generador pseudoaleatorio reproducible (mulberry32) ──────────────────────
function crearRandom(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = crearRandom(2026);
const entre = (min, max) => min + Math.floor(rnd() * (max - min + 1));
const elegirPonderado = (opciones) => {
  const total = opciones.reduce((s, o) => s + o.peso, 0);
  let r = rnd() * total;
  for (const o of opciones) { r -= o.peso; if (r <= 0) return o; }
  return opciones[opciones.length - 1];
};
function poisson(lambda) {
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rnd(); } while (p > L);
  return k - 1;
}

// ── Fechas: un "día" es una fecha calendario argentina, guardada como Date UTC 00:00 ──
const DIA_MS = 86400000;
const sumarDias = (dia, n) => new Date(dia.getTime() + n * DIA_MS);
const fechaSql = (dia) => dia.toISOString().slice(0, 10);              // 'YYYY-MM-DD'
// Hora argentina (h:m) de un día → timestamp UTC en texto para columnas TIMESTAMP
const timestampSql = (dia, h, m = 0) =>
  new Date(dia.getTime() + ((h + OFFSET_AR_HORAS) * 60 + m) * 60000).toISOString().replace('T', ' ').slice(0, 19);

function hoyArgentina() {
  const ahoraAr = new Date(Date.now() - OFFSET_AR_HORAS * 3600000);
  return {
    dia: new Date(Date.UTC(ahoraAr.getUTCFullYear(), ahoraAr.getUTCMonth(), ahoraAr.getUTCDate())),
    hora: ahoraAr.getUTCHours() + ahoraAr.getUTCMinutes() / 60,
  };
}

// ── Catálogo ─────────────────────────────────────────────────────────────────
const PRODUCTOS = [
  // precio_lista en $; popularidad relativa; consumo de insumos por unidad (bolsa de 100 g)
  { clave: 'clasicas', nombre: 'Papas Clásicas 100g',        descripcion: 'Sabor original, la variedad estrella', precio: 750, peso: 1.3 },
  { clave: 'cheddar',  nombre: 'Papas Queso Cheddar 100g',   descripcion: 'Saborizadas con queso cheddar',       precio: 820, peso: 1.1 },
  { clave: 'jamon',    nombre: 'Papas Jamón Ahumado 100g',   descripcion: 'Saborizadas con jamón ahumado',       precio: 820, peso: 0.9 },
  { clave: 'crema',    nombre: 'Papas Crema y Cebolla 100g', descripcion: 'Saborizadas con crema y cebolla',     precio: 820, peso: 1.0 },
  { clave: 'picante',  nombre: 'Papas Picante 100g',         descripcion: 'Sabor picante intenso',               precio: 790, peso: 0.8 },
];

const INSUMOS = [
  // consumo por unidad producida; costo de compra; proveedor; cada cuántas semanas se compra
  { clave: 'papa',   nombre: 'Papa fresca',                   descripcion: 'Insumo principal — papa lavada lista para procesar', categoria: 'Insumo',    unidad: 'kg',     porUnidad: 0.4,   costo: 350,   proveedor: 0, semanasCompra: 1 },
  { clave: 'aceite', nombre: 'Aceite de girasol',             descripcion: 'Insumo — aceite de girasol para fritura',            categoria: 'Insumo',    unidad: 'litros', porUnidad: 0.035, costo: 2600,  proveedor: 1, semanasCompra: 2 },
  { clave: 'sal',    nombre: 'Sal fina',                      descripcion: 'Insumo — sal fina para condimentar',                 categoria: 'Insumo',    unidad: 'kg',     porUnidad: 0.002, costo: 600,   proveedor: 0, semanasCompra: 4 },
  { clave: 'bolsas', nombre: 'Bolsas packaging 100g (x1000)', descripcion: 'Packaging — bolsas impresas para producto de 100g',  categoria: 'Packaging', unidad: 'pack',   porUnidad: 0.001, costo: 45000, proveedor: 2, semanasCompra: 4 },
];

const PROVEEDORES = [
  { nombre: 'Agro San Luis S.A.',     email: 'contacto@agrosanluis.com.ar', telefono: '2664501234', condicion: '30 días', dias: 30 },
  { nombre: 'Aceites del Sur S.R.L.', email: 'ventas@aceitesdelsur.com.ar', telefono: '2914502345', condicion: 'Contado', dias: 0 },
  { nombre: 'Packaging Córdoba S.A.', email: 'pedidos@packagingcba.com.ar', telefono: '3514503456', condicion: '60 días', dias: 60 },
];

const CLIENTES = [
  // peso = frecuencia de compra; cant = unidades por línea; pago = días entre factura y pago
  { nombre: 'Kiosco El Rincón',           email: 'kioscoelrincon@gmail.com',           telefono: '3512101010', direccion: 'Av. Colón 480, Córdoba',                       peso: 3, cant: [10, 30],   lineas: [1, 3], pago: [20, 30] },
  { nombre: 'Despensa Don Ramón',         email: 'donramon.despensa@gmail.com',        telefono: '1143202020', direccion: 'Av. Corrientes 1850, Buenos Aires',            peso: 3, cant: [20, 50],   lineas: [2, 4], pago: [28, 40] },
  { nombre: 'Almacén La Esquina',         email: 'laesquinarosario@gmail.com',         telefono: '3414303030', direccion: 'San Martín 620, Rosario',                      peso: 2, cant: [20, 50],   lineas: [1, 3], pago: [30, 45] },
  { nombre: 'Supermercado Avenida',       email: 'compras@supermercadoavenida.com.ar', telefono: '2614404040', direccion: 'Av. San Martín 1120, Mendoza',                 peso: 2, cant: [60, 150],  lineas: [3, 5], pago: [30, 40] },
  { nombre: 'Minimercado Los Andes',      email: 'losandes.mini@gmail.com',            telefono: '3515505050', direccion: 'Bv. Los Andes 330, Villa Carlos Paz, Córdoba', peso: 2, cant: [30, 80],   lineas: [2, 4], pago: [35, 55] },
  // Cliente grande y mal pagador: genera deuda vencida para el aging
  { nombre: 'Distribuidora Norte Snacks', email: 'compras@nortesnacks.com.ar',         telefono: '3814606060', direccion: 'Av. Belgrano 2100, San Miguel de Tucumán',     peso: 1, cant: [100, 200], lineas: [3, 5], pago: [45, 100] },
];

// Estacionalidad mensual (verano y fiestas venden más) y crecimiento anual suave
const ESTACIONALIDAD = [1.25, 1.2, 1.05, 0.95, 0.9, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.3];
const VENTAS_POR_DIA = { habil: 1.6, sabado: 0.8 };
const CRECIMIENTO_ANUAL = 0.10;

// Descuento por volumen sobre el precio de lista (máximo 10 %)
function precioCobrado(precioLista, cantidad) {
  const descuento =
    cantidad >= 150 ? 0.10 :
    cantidad >= 100 ? 0.08 :
    cantidad >= 60  ? 0.05 :
    rnd() < 0.2     ? 0.03 : 0;
  // Redondeo hacia arriba a múltiplos de $5, para no pasar nunca del 10 % de descuento
  return Math.ceil((precioLista * (1 - descuento)) / 5) * 5;
}
const redondear2 = (n) => Math.round(n * 100) / 100;

// ═════════════════════════════════════════════════════════════════════════════
// 1) Simulación en memoria: arma la lista de eventos en orden cronológico
// ═════════════════════════════════════════════════════════════════════════════
function simular() {
  const { dia: hoy, hora: horaActual } = hoyArgentina();
  const inicio = new Date(Date.UTC(hoy.getUTCFullYear(), 0, 1)); // 1 de enero del año en curso
  const inicioMs = inicio.getTime();

  const eventos = []; // { orden: timestamp ms, tipo, ... }
  const agregar = (dia, h, m, evento) =>
    eventos.push({ ...evento, orden: dia.getTime() + ((h + OFFSET_AR_HORAS) * 60 + m) * 60000, ts: timestampSql(dia, h, m), dia });

  const stock = Object.fromEntries([...PRODUCTOS, ...INSUMOS].map((i) => [i.clave, 0]));
  // Demanda (unidades pedidas) por producto y semana, para planificar la producción
  let demandaSemanaActual = Object.fromEntries(PRODUCTOS.map((p) => [p.clave, 0]));
  const historialSemanas = [];

  // Stock inicial (día anterior al inicio): dos semanas de producción típica
  const diaInicial = sumarDias(inicio, -1);
  const stockInicialProducto = { clasicas: 900, cheddar: 750, jamon: 600, crema: 700, picante: 550 };
  for (const p of PRODUCTOS) {
    stock[p.clave] = stockInicialProducto[p.clave];
    agregar(diaInicial, 8, 0, { tipo: 'mov', item: p.clave, mov: 'entrada', cantidad: stock[p.clave], obs: 'Stock inicial', usuario: 'admin' });
  }
  for (const i of INSUMOS) {
    const inicial = Math.ceil(3500 * i.porUnidad * 2 * 100) / 100; // ~2 semanas de producción
    stock[i.clave] = inicial;
    agregar(diaInicial, 8, 0, { tipo: 'mov', item: i.clave, mov: 'entrada', cantidad: inicial, obs: 'Stock inicial', usuario: 'admin' });
  }

  // Las últimas 2 semanas la línea de Jamón y Picante está parada por mantenimiento:
  // no se producen y quedan con stock en alerta (para mostrar el módulo de alertas).
  const ultimoLunes = sumarDias(hoy, -((hoy.getUTCDay() + 6) % 7)); // último lunes <= hoy
  const inicioParada = sumarDias(ultimoLunes, -7);

  let ventaNro = 0;
  for (let dia = inicio; dia.getTime() <= hoy.getTime(); dia = sumarDias(dia, 1)) {
    const dow = dia.getUTCDay(); // 0 = domingo
    const esHoy = dia.getTime() === hoy.getTime();

    // ── Lunes 7:00: compra de insumos y producción de la semana ──────────────
    if (dow === 1 && !(esHoy && horaActual < 7)) {
      historialSemanas.push(demandaSemanaActual);
      demandaSemanaActual = Object.fromEntries(PRODUCTOS.map((p) => [p.clave, 0]));
      const ultimas = historialSemanas.slice(-4);
      const plan = {};
      for (const p of PRODUCTOS) {
        const promedio = ultimas.length ? ultimas.reduce((s, w) => s + w[p.clave], 0) / ultimas.length : 450;
        // Stock objetivo después de producir: ~3 semanas de demanda
        const objetivo = Math.max(400, Math.round(promedio * 3 / 10) * 10);
        let producir = Math.max(0, objetivo - stock[p.clave]);
        if (dia.getTime() >= inicioParada.getTime() && (p.clave === 'jamon' || p.clave === 'picante')) producir = 0;
        plan[p.clave] = Math.round(producir / 10) * 10;
      }
      const totalProducir = Object.values(plan).reduce((s, n) => s + n, 0);

      // Compras de insumos (6:30): si lo que hay no cubre la producción + 1 semana de
      // reserva, se compra para varias semanas (papa cada semana; el resto, para 2 a 4)
      for (const i of INSUMOS) {
        const necesario = totalProducir * i.porUnidad;
        const reserva = 3500 * i.porUnidad; // ~1 semana
        if (stock[i.clave] < necesario + reserva) {
          const cubrir = necesario + reserva * i.semanasCompra - stock[i.clave];
          const unidadCompra = i.clave === 'bolsas' ? 1 : i.clave === 'sal' ? 5 : 10;
          const cantidad = Math.ceil(cubrir / unidadCompra) * unidadCompra;
          stock[i.clave] = redondear2(stock[i.clave] + cantidad);
          const prov = PROVEEDORES[i.proveedor];
          const monto = redondear2(cantidad * i.costo);
          agregar(dia, 6, 30, { tipo: 'mov', item: i.clave, mov: 'entrada', cantidad, obs: `Compra ${i.nombre.toLowerCase()} — ${prov.nombre}`, usuario: 'admin' });
          agregar(dia, 6, 31, { tipo: 'factura_prov', proveedor: i.proveedor, monto, vencimiento: sumarDias(dia, prov.dias), obs: `Factura compra ${i.nombre.toLowerCase()} (${cantidad} ${i.unidad})` });
          // Pago: contado el mismo día; el resto al vencimiento (con hasta 3 días de demora)
          const contado = prov.dias === 0;
          const diaPago = contado ? dia : sumarDias(dia, prov.dias + entre(0, 3));
          if (contado || diaPago.getTime() < hoy.getTime()) {
            agregar(diaPago, contado ? 6 : 11, contado ? 32 : entre(0, 59), { tipo: 'pago_prov', proveedor: i.proveedor, monto, obs: `Pago transferencia — factura compra ${i.nombre.toLowerCase()} del ${fechaSql(dia)}` });
          }
        }
      }

      // Producción (7:00): entra producto terminado y se consumen insumos
      if (totalProducir > 0) {
        for (const p of PRODUCTOS) {
          if (!plan[p.clave]) continue;
          stock[p.clave] += plan[p.clave];
          agregar(dia, 7, 0, { tipo: 'mov', item: p.clave, mov: 'entrada', cantidad: plan[p.clave], obs: `Producción semanal — semana del ${fechaSql(dia)}`, usuario: 'oper' });
        }
        for (const i of INSUMOS) {
          const consumo = redondear2(totalProducir * i.porUnidad);
          stock[i.clave] = redondear2(stock[i.clave] - consumo);
          agregar(dia, 7, 1, { tipo: 'mov', item: i.clave, mov: 'salida', cantidad: consumo, obs: `Consumo producción — semana del ${fechaSql(dia)}`, usuario: 'oper' });
        }
      }
    }

    // ── Ventas del día (lunes a sábado, de 9 a 18 h) ─────────────────────────
    if (dow === 0) continue;
    const anios = (dia.getTime() - inicioMs) / (365 * DIA_MS);
    const lambda = (dow === 6 ? VENTAS_POR_DIA.sabado : VENTAS_POR_DIA.habil)
      * ESTACIONALIDAD[dia.getUTCMonth()] * (1 + CRECIMIENTO_ANUAL * anios);
    const horas = Array.from({ length: poisson(lambda) }, () => entre(9 * 60, 17 * 60 + 59)).sort((a, b) => a - b);

    for (const minutos of horas) {
      if (esHoy && minutos / 60 >= horaActual) continue; // no generar ventas "en el futuro"
      const clienteIdx = CLIENTES.indexOf(elegirPonderado(CLIENTES));
      const cliente = CLIENTES[clienteIdx];

      // Productos distintos para cada línea
      const disponibles = [...PRODUCTOS];
      const lineas = [];
      for (let n = entre(...cliente.lineas); n > 0 && disponibles.length; n--) {
        const p = elegirPonderado(disponibles);
        disponibles.splice(disponibles.indexOf(p), 1);
        const pedido = Math.round(entre(...cliente.cant) / 10) * 10;
        // La producción se planifica con lo PEDIDO: si se usara lo vendido (que ya viene
        // recortado por falta de stock), cada semana se produciría menos que la anterior.
        demandaSemanaActual[p.clave] += pedido;
        const cantidad = Math.min(pedido, Math.floor(stock[p.clave] / 10) * 10); // no vender sin stock
        if (cantidad <= 0) continue;
        stock[p.clave] -= cantidad;
        lineas.push({ producto: p.clave, cantidad, precio: precioCobrado(p.precio, cantidad) });
      }
      if (!lineas.length) continue;

      ventaNro++;
      const total = redondear2(lineas.reduce((s, l) => s + l.cantidad * l.precio, 0));
      const h = Math.floor(minutos / 60), m = minutos % 60;
      agregar(dia, h, m, {
        tipo: 'venta', nro: ventaNro, cliente: clienteIdx, lineas, total,
        usuario: rnd() < 0.75 ? 'oper' : 'admin',
        vencimiento: sumarDias(dia, DIAS_VENCIMIENTO_FACTURA),
      });

      // Pago de la factura: a veces en dos partes
      const demora = entre(...cliente.pago);
      const parcial = rnd() < 0.2;
      const pagos = parcial
        ? [{ dias: Math.round(demora * 0.6), monto: redondear2(Math.round(total * 0.5 / 100) * 100) }, { dias: demora + entre(5, 20), monto: null }]
        : [{ dias: demora, monto: total }];
      let pagado = 0;
      for (let idx = 0; idx < pagos.length; idx++) {
        const diaPago = sumarDias(dia, pagos[idx].dias);
        if (diaPago.getTime() >= hoy.getTime()) break; // todavía no pagó
        const monto = pagos[idx].monto ?? redondear2(total - pagado);
        pagado = redondear2(pagado + monto);
        const concepto = !parcial ? 'Pago' : idx === 0 ? 'Pago parcial' : 'Pago saldo';
        agregar(diaPago, entre(10, 16), entre(0, 59), {
          tipo: 'pago_cli', cliente: clienteIdx, monto,
          obs: `${concepto} ${rnd() < 0.7 ? 'transferencia' : 'cheque'} — Venta #${ventaNro}`,
        });
      }
    }
  }

  eventos.sort((a, b) => a.orden - b.orden);
  return { eventos, stockFinal: stock, inicio, hoy };
}

// ═════════════════════════════════════════════════════════════════════════════
// 2) Inserción en la base, en orden cronológico (los id quedan en el mismo orden)
// ═════════════════════════════════════════════════════════════════════════════
async function seed() {
  const client = await pool.connect();
  try {
    console.log('Iniciando seed...');
    await client.query('BEGIN');

    await client.query(`
      TRUNCATE detalle_venta, venta,
               cuenta_corriente_cliente, cuenta_corriente_proveedor,
               movimiento_stock,
               item_inventario,
               cliente, proveedor,
               usuario
      RESTART IDENTITY CASCADE
    `);
    console.log('✓ tablas vaciadas');

    // ── Usuarios ──────────────────────────────────────────────────────────────
    // Contraseña acorde a la política de seguridad vigente (8+ caracteres,
    // mayúscula, minúscula, número y carácter especial)
    const hash = await bcrypt.hash('Seminario2026!', SALT_ROUNDS);
    const usuarios = {};
    for (const [clave, nombre, email, rol] of [
      ['admin', 'Admin Principal',    'admin@crunchsnacks.com.ar',          'administrador'],
      ['oper',  'Juan Operador',      'operador@crunchsnacks.com.ar',       'operador'],
      ['admcn', 'Ana Administración', 'administracion@crunchsnacks.com.ar', 'administracion'],
    ]) {
      const { rows: [u] } = await client.query(
        'INSERT INTO usuario (nombre, email, password_hash, rol) VALUES ($1, $2, $3, $4) RETURNING id',
        [nombre, email, hash, rol]
      );
      usuarios[clave] = u.id;
    }
    console.log('✓ usuarios');

    const proveedorIds = [];
    for (const p of PROVEEDORES) {
      const { rows: [r] } = await client.query(
        'INSERT INTO proveedor (nombre, email, telefono, condicion_pago) VALUES ($1, $2, $3, $4) RETURNING id',
        [p.nombre, p.email, p.telefono, p.condicion]
      );
      proveedorIds.push(r.id);
    }
    console.log('✓ proveedores');

    const clienteIds = [];
    for (const c of CLIENTES) {
      const { rows: [r] } = await client.query(
        'INSERT INTO cliente (nombre, email, telefono, direccion) VALUES ($1, $2, $3, $4) RETURNING id',
        [c.nombre, c.email, c.telefono, c.direccion]
      );
      clienteIds.push(r.id);
    }
    console.log('✓ clientes');

    // ── Simulación ────────────────────────────────────────────────────────────
    const { eventos, stockFinal, inicio, hoy } = simular();

    // Ítems: el stock_actual es el que resulta de todos los movimientos simulados.
    // Punto de reorden ≈ 1 semana de ventas (productos) o de consumo (insumos).
    const reorden = { clasicas: 450, cheddar: 400, jamon: 330, crema: 360, picante: 300,
                      papa: 700, aceite: 60, sal: 4, bolsas: 2 };
    const itemIds = {};
    for (const p of PRODUCTOS) {
      const { rows: [r] } = await client.query(
        `INSERT INTO item_inventario (nombre, descripcion, categoria, unidad_medida, stock_actual, punto_reorden, precio_lista)
         VALUES ($1, $2, 'Producto terminado', 'unid', $3, $4, $5) RETURNING id`,
        [p.nombre, p.descripcion, stockFinal[p.clave], reorden[p.clave], p.precio]
      );
      itemIds[p.clave] = r.id;
    }
    for (const i of INSUMOS) {
      const { rows: [r] } = await client.query(
        `INSERT INTO item_inventario (nombre, descripcion, categoria, unidad_medida, stock_actual, punto_reorden)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [i.nombre, i.descripcion, i.categoria, i.unidad, stockFinal[i.clave], reorden[i.clave]]
      );
      itemIds[i.clave] = r.id;
    }
    console.log('✓ items inventario');

    const saldoCliente = clienteIds.map(() => 0);
    const saldoProveedor = proveedorIds.map(() => 0);
    const precioLista = Object.fromEntries(PRODUCTOS.map((p) => [p.clave, p.precio]));
    let ventas = 0;

    for (const e of eventos) {
      switch (e.tipo) {
        case 'mov':
          await client.query(
            `INSERT INTO movimiento_stock (item_id, usuario_id, tipo, cantidad, fecha, observacion)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [itemIds[e.item], usuarios[e.usuario], e.mov, e.cantidad, e.ts, e.obs]
          );
          break;

        case 'venta': {
          // Mismo flujo que POST /api/ventas
          const { rows: [v] } = await client.query(
            'INSERT INTO venta (cliente_id, usuario_id, fecha, total_monto) VALUES ($1, $2, $3, $4) RETURNING id',
            [clienteIds[e.cliente], usuarios[e.usuario], e.ts, e.total]
          );
          for (const l of e.lineas) {
            if (l.precio > precioLista[l.producto] || l.precio < precioLista[l.producto] * 0.9) {
              throw new Error(`Precio fuera de rango en venta #${v.id}`);
            }
            await client.query(
              'INSERT INTO detalle_venta (venta_id, item_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)',
              [v.id, itemIds[l.producto], l.cantidad, l.precio]
            );
            await client.query(
              `INSERT INTO movimiento_stock (item_id, usuario_id, tipo, cantidad, fecha, observacion)
               VALUES ($1, $2, 'salida', $3, $4, $5)`,
              [itemIds[l.producto], usuarios[e.usuario], l.cantidad, e.ts, `Venta #${v.id}`]
            );
          }
          saldoCliente[e.cliente] = redondear2(saldoCliente[e.cliente] + e.total);
          await client.query(
            `INSERT INTO cuenta_corriente_cliente (cliente_id, tipo, monto, saldo_actual, fecha, vencimiento, observacion)
             VALUES ($1, 'factura', $2, $3, $4, $5, $6)`,
            [clienteIds[e.cliente], e.total, saldoCliente[e.cliente], fechaSql(e.dia), fechaSql(e.vencimiento), `Venta #${v.id}`]
          );
          if (v.id !== e.nro) throw new Error(`Numeración de ventas desfasada (${v.id} ≠ ${e.nro})`);
          ventas++;
          break;
        }

        case 'pago_cli':
          saldoCliente[e.cliente] = redondear2(saldoCliente[e.cliente] - e.monto);
          await client.query(
            `INSERT INTO cuenta_corriente_cliente (cliente_id, tipo, monto, saldo_actual, fecha, observacion)
             VALUES ($1, 'pago', $2, $3, $4, $5)`,
            [clienteIds[e.cliente], e.monto, saldoCliente[e.cliente], fechaSql(e.dia), e.obs]
          );
          break;

        case 'factura_prov':
          saldoProveedor[e.proveedor] = redondear2(saldoProveedor[e.proveedor] + e.monto);
          await client.query(
            `INSERT INTO cuenta_corriente_proveedor (proveedor_id, tipo, monto, saldo_actual, fecha, vencimiento, observacion)
             VALUES ($1, 'factura', $2, $3, $4, $5, $6)`,
            [proveedorIds[e.proveedor], e.monto, saldoProveedor[e.proveedor], fechaSql(e.dia), fechaSql(e.vencimiento), e.obs]
          );
          break;

        case 'pago_prov':
          saldoProveedor[e.proveedor] = redondear2(saldoProveedor[e.proveedor] - e.monto);
          await client.query(
            `INSERT INTO cuenta_corriente_proveedor (proveedor_id, tipo, monto, saldo_actual, fecha, observacion)
             VALUES ($1, 'pago', $2, $3, $4, $5)`,
            [proveedorIds[e.proveedor], e.monto, saldoProveedor[e.proveedor], fechaSql(e.dia), e.obs]
          );
          break;

        default:
          throw new Error(`Evento desconocido: ${e.tipo}`);
      }
    }

    await client.query('COMMIT');
    console.log(`✓ historia del ${fechaSql(inicio)} al ${fechaSql(hoy)}: ${ventas} ventas, ${eventos.length} eventos`);

    console.log('\nSeed completado exitosamente.');
    console.log('\nCredenciales de acceso:');
    console.log('  administrador  → admin@crunchsnacks.com.ar          / Seminario2026!');
    console.log('  operador       → operador@crunchsnacks.com.ar       / Seminario2026!');
    console.log('  administracion → administracion@crunchsnacks.com.ar / Seminario2026!');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Error en seed:', err);
  process.exit(1);
});
