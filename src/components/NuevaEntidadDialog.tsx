import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, type Cliente, type Proveedor } from "@/lib/api";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type TipoEntidad = "cliente" | "proveedor";
export type Entidad = Cliente | Proveedor;

interface NuevaEntidadDialogProps {
  tipo: TipoEntidad;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (entidad: Entidad) => void;
}

const inputClass =
  "w-full rounded-lg border bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

function Opcional() {
  return <span className="text-muted-foreground font-normal">(opcional)</span>;
}

/**
 * Modal reutilizable para dar de alta un cliente o un proveedor.
 * Se usa en Cuentas corrientes y, anidado, dentro del diálogo "Registrar venta".
 */
export function NuevaEntidadDialog({ tipo, open, onOpenChange, onCreated }: NuevaEntidadDialogProps) {
  const queryClient = useQueryClient();
  const esCliente = tipo === "cliente";
  const listaKey = esCliente ? "clientes" : "proveedores";

  const [nombre, setNombre] = useState("");
  const [email, setEmail] = useState("");
  const [telefono, setTelefono] = useState("");
  // "direccion" para clientes, "condicion_pago" para proveedores
  const [extra, setExtra] = useState("");

  function resetForm() {
    setNombre("");
    setEmail("");
    setTelefono("");
    setExtra("");
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetForm();
    onOpenChange(next);
  }

  const mutation = useMutation({
    mutationFn: (): Promise<Entidad> => {
      const base = {
        nombre: nombre.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(telefono.trim() ? { telefono: telefono.trim() } : {}),
      };
      return esCliente
        ? api.clientes.create({ ...base, ...(extra.trim() ? { direccion: extra.trim() } : {}) })
        : api.proveedores.create({ ...base, ...(extra.trim() ? { condicion_pago: extra.trim() } : {}) });
    },
    onSuccess: (entidad) => {
      // Lo agregamos ya mismo a la lista en caché (así el desplegable lo muestra sin esperar
      // la recarga) y después invalidamos para que se vuelva a pedir al backend.
      queryClient.setQueryData<Entidad[]>([listaKey], (prev) =>
        prev ? [...prev, entidad].sort((a, b) => a.nombre.localeCompare(b.nombre)) : prev
      );
      queryClient.invalidateQueries({ queryKey: [listaKey] });
      toast.success(`${esCliente ? "Cliente" : "Proveedor"} "${entidad.nombre}" creado correctamente`);
      onCreated?.(entidad);
      handleOpenChange(false);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : `Error al crear el ${tipo}`);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Los eventos de React burbujean por el árbol de componentes aunque el modal esté en un
    // portal: sin esto, el submit también dispararía el formulario de venta que está "debajo".
    e.stopPropagation();
    if (!nombre.trim()) {
      toast.error("El nombre es obligatorio");
      return;
    }
    mutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !mutation.isPending && handleOpenChange(next)}>
      <DialogContent className="max-w-md gap-0 p-0 bg-card rounded-2xl sm:rounded-2xl shadow-2xl">
        <div className="px-6 py-5 border-b">
          <DialogTitle className="text-lg font-display font-semibold text-card-foreground">
            {esCliente ? "Nuevo cliente" : "Nuevo proveedor"}
          </DialogTitle>
          <DialogDescription className="mt-0.5">
            Completá los datos para dar de alta {esCliente ? "el cliente" : "el proveedor"}.
          </DialogDescription>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="space-y-2">
            <label className="text-sm font-medium text-card-foreground">Nombre / razón social *</label>
            <input
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder={esCliente ? "Ej: Almacén Don Pedro" : "Ej: Distribuidora del Sur S.A."}
              className={inputClass}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-card-foreground">
              Email <Opcional />
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="contacto@ejemplo.com"
              className={inputClass}
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-card-foreground">
              Teléfono <Opcional />
            </label>
            <input
              type="tel"
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Ej: 351 555-1234"
              className={inputClass}
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-card-foreground">
              {esCliente ? "Dirección" : "Condición de pago"} <Opcional />
            </label>
            <input
              type="text"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              placeholder={esCliente ? "Ej: Av. Colón 1234, Córdoba" : "Ej: 30 días"}
              maxLength={esCliente ? undefined : 100}
              className={inputClass}
            />
          </div>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={() => handleOpenChange(false)}
              disabled={mutation.isPending}
              className="flex-1 py-2.5 rounded-lg border text-sm font-medium hover:bg-muted transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="flex-1 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              {mutation.isPending ? "Guardando..." : "Guardar"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
