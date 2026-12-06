import { useState } from "react";

// Estado del filtro de historiales ("Ver últimas N" + Desde/Hasta).
// Lo usan Reportes, Ventas y Cuentas junto con el componente <FiltroHistorial>.
// Cada llamada a useFiltroHistorial() tiene su propio estado.

export const TOPE_POR_DEFECTO = 20;

/** Fecha ISO → 'YYYY-MM-DD' del día en Argentina, para comparar con los <input type="date"> */
export const diaArgentina = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

export function useFiltroHistorial() {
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

export type FiltroHistorialEstado = ReturnType<typeof useFiltroHistorial>;
