const { Pool, types } = require('pg');

// Las columnas TIMESTAMP (sin zona) se llenan con now() en un servidor PostgreSQL
// configurado en UTC, así que guardan la hora UTC. Por defecto node-pg las interpreta
// como hora local del proceso Node (America/Buenos_Aires) y las corre +3 h al
// serializarlas. Acá le indicamos que esos valores están en UTC.
const TIMESTAMP_OID = 1114;
types.setTypeParser(TIMESTAMP_OID, (valor) => (valor === null ? null : new Date(`${valor.replace(' ', 'T')}Z`)));

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

pool.on('error', (err) => {
  console.error('Error inesperado en el pool de PostgreSQL:', err);
  process.exit(-1);
});

module.exports = pool;
