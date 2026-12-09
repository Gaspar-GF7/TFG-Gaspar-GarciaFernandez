const router = require('express').Router();
const pool   = require('../config/db');
const auth   = require('../middleware/auth');
const roles  = require('../middleware/roles');
const { getIo } = require('../socket');

const todosRoles = [auth, roles('administrador', 'operador', 'administracion')];
const soloAdmin  = [auth, roles('administrador')];
// El stock mínimo lo pueden ajustar quienes gestionan el stock.
const ajusteMinimo = [auth, roles('administrador', 'operador')];

const esProductoTerminado = (categoria) => categoria?.toLowerCase() === 'producto terminado';

// Los productos terminados son bolsas: stock y punto de reorden van en unidades enteras.
// Devuelve el mensaje de error, o null si está bien.
function validarEnterosProducto(categoria, campos) {
  if (!esProductoTerminado(categoria)) return null;
  for (const [nombre, valor] of Object.entries(campos)) {
    if (valor != null && !Number.isInteger(Number(valor))) {
      return `${nombre} debe ser un número entero en un producto terminado`;
    }
  }
  return null;
}

// GET /api/inventario  (filtros opcionales: ?categoria=&search=&bajo_stock=1)
router.get('/', ...todosRoles, async (req, res) => {
  const { categoria, search, bajo_stock } = req.query;
  const conditions = [];
  const params = [];

  if (categoria) {
    params.push(categoria);
    conditions.push(`categoria = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(nombre ILIKE $${params.length} OR descripcion ILIKE $${params.length})`);
  }
  if (bajo_stock === '1') {
    conditions.push('stock_actual <= punto_reorden');
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const { rows } = await pool.query(
      `SELECT * FROM item_inventario ${where} ORDER BY nombre`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/inventario/categorias  → lista de categorías únicas
router.get('/categorias', ...todosRoles, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT categoria FROM item_inventario
       WHERE categoria IS NOT NULL ORDER BY categoria`
    );
    res.json(rows.map(r => r.categoria));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/inventario/:id
router.get('/:id', ...todosRoles, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM item_inventario WHERE id = $1',
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Item no encontrado' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// POST /api/inventario  (admin)
router.post('/', ...soloAdmin, async (req, res) => {
  const { nombre, descripcion, categoria, unidad_medida, stock_actual, punto_reorden, precio_lista } = req.body;
  if (!nombre) return res.status(400).json({ error: 'nombre es requerido' });
  if (precio_lista != null && !(Number(precio_lista) > 0)) {
    return res.status(400).json({ error: 'precio_lista debe ser mayor a 0' });
  }
  const errorEnteros = validarEnterosProducto(categoria, { stock_actual, punto_reorden });
  if (errorEnteros) return res.status(400).json({ error: errorEnteros });
  try {
    const { rows } = await pool.query(
      `INSERT INTO item_inventario (nombre, descripcion, categoria, unidad_medida, stock_actual, punto_reorden, precio_lista)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [nombre, descripcion ?? null, categoria ?? null, unidad_medida ?? null,
       stock_actual ?? 0, punto_reorden ?? 0, precio_lista ?? null]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// PUT /api/inventario/:id  (admin)
router.put('/:id', ...soloAdmin, async (req, res) => {
  const { nombre, descripcion, categoria, unidad_medida, punto_reorden, precio_lista } = req.body;
  if (!nombre) return res.status(400).json({ error: 'nombre es requerido' });
  if (precio_lista != null && !(Number(precio_lista) > 0)) {
    return res.status(400).json({ error: 'precio_lista debe ser mayor a 0' });
  }
  const errorEnteros = validarEnterosProducto(categoria, { punto_reorden });
  if (errorEnteros) return res.status(400).json({ error: errorEnteros });
  try {
    // precio_lista es opcional: si no viene en el body se conserva el actual
    const { rows } = await pool.query(
      `UPDATE item_inventario
       SET nombre=$1, descripcion=$2, categoria=$3, unidad_medida=$4, punto_reorden=$5,
           precio_lista = CASE WHEN $7 THEN $6::numeric ELSE precio_lista END
       WHERE id=$8
       RETURNING *`,
      [nombre, descripcion ?? null, categoria ?? null, unidad_medida ?? null,
       punto_reorden ?? 0, precio_lista ?? null, precio_lista !== undefined, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Item no encontrado' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// PATCH /api/inventario/:id/punto-reorden  (admin y operador)
// Cambia solo el stock mínimo (punto de reorden); no toca ningún otro dato del ítem.
router.patch('/:id/punto-reorden', ...ajusteMinimo, async (req, res) => {
  const { punto_reorden } = req.body;
  const valor = Number(punto_reorden);
  if (punto_reorden == null || punto_reorden === '' || !Number.isFinite(valor) || valor < 0) {
    return res.status(400).json({ error: 'punto_reorden debe ser un número mayor o igual a 0' });
  }
  try {
    const { rows: actual } = await pool.query(
      'SELECT categoria FROM item_inventario WHERE id = $1',
      [req.params.id]
    );
    if (!actual[0]) return res.status(404).json({ error: 'Item no encontrado' });
    const errorEnteros = validarEnterosProducto(actual[0].categoria, { punto_reorden: valor });
    if (errorEnteros) return res.status(400).json({ error: errorEnteros });

    const { rows } = await pool.query(
      'UPDATE item_inventario SET punto_reorden = $1 WHERE id = $2 RETURNING *',
      [valor, req.params.id]
    );
    // Las pantallas abiertas (Stock, Dashboard) refrescan el inventario con este evento
    getIo()?.emit('stock:actualizado', { item_id: rows[0].id, stock_actual: Number(rows[0].stock_actual) });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// DELETE /api/inventario/:id  (admin)
router.delete('/:id', ...soloAdmin, async (req, res) => {
  try {
    const { rows: movs } = await pool.query(
      'SELECT id FROM movimiento_stock WHERE item_id=$1 LIMIT 1',
      [req.params.id]
    );
    if (movs.length) {
      return res.status(409).json({ error: 'No se puede eliminar: el item tiene movimientos asociados' });
    }
    const { rows } = await pool.query(
      'DELETE FROM item_inventario WHERE id=$1 RETURNING id',
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Item no encontrado' });
    res.json({ message: 'Item eliminado' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

module.exports = router;
