import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Pencil, UserPlus, UserX, UserCheck, XCircle, Users } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { api, type User, type Usuario } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

// ── Sección Usuarios: alta, modificación y baja (solo administrador) ─────────
// La baja es lógica: el usuario se desactiva (no puede iniciar sesión) pero se
// conserva, porque figura en ventas, movimientos y cuentas que ya registró.

type Rol = User["rol"];

const ROLES: { value: Rol; label: string; descripcion: string }[] = [
  { value: "administrador",  label: "Administrador",  descripcion: "Acceso total, incluida esta sección" },
  { value: "operador",       label: "Operador",       descripcion: "Stock y ventas" },
  { value: "administracion", label: "Administración", descripcion: "Ventas y cuentas corrientes" },
];
const rolLabel = Object.fromEntries(ROLES.map((r) => [r.value, r.label])) as Record<Rol, string>;

const rolBadge: Record<Rol, string> = {
  administrador:  "bg-primary/10 text-primary",
  operador:       "bg-blue-500/10 text-blue-600",
  administracion: "bg-violet-500/10 text-violet-600",
};

// Misma política que el backend (backend/src/utils/passwordPolicy.js)
const passwordSchema = z
  .string()
  .min(8, "Al menos 8 caracteres")
  .regex(/[A-Z]/, "Al menos una mayúscula")
  .regex(/[a-z]/, "Al menos una minúscula")
  .regex(/[0-9]/, "Al menos un número")
  .regex(/[!@#$%^&*(),.?":{}|<>_\-+=[\]/\\;'~`]/, "Al menos un carácter especial (@ # $ % ! & *)");

const baseSchema = z.object({
  nombre: z.string().trim().min(1, "El nombre es obligatorio"),
  email: z.string().trim().min(1, "El email es obligatorio").email("Email inválido"),
  rol: z.enum(["administrador", "operador", "administracion"], { required_error: "Elegí un rol" }),
});
// En el alta la contraseña es obligatoria; en la edición no se toca
const altaSchema = baseSchema.extend({ password: passwordSchema });
const edicionSchema = baseSchema.extend({ password: z.string().optional() });

type UsuarioFormValues = z.infer<typeof edicionSchema>;

// ── Diálogo de alta / edición ─────────────────────────────────────────────────

interface UsuarioDialogProps {
  open: boolean;
  usuario: Usuario | null;        // null = alta; con datos = edición
  esUnoMismo: boolean;            // el admin editándose a sí mismo no puede cambiar su rol
  onOpenChange: (open: boolean) => void;
}

function UsuarioDialog({ open, usuario, esUnoMismo, onOpenChange }: UsuarioDialogProps) {
  const queryClient = useQueryClient();
  const esEdicion = usuario !== null;

  const form = useForm<UsuarioFormValues>({
    resolver: zodResolver(esEdicion ? edicionSchema : altaSchema),
    defaultValues: { nombre: "", email: "", rol: "operador", password: "" },
  });

  // Al abrir, el formulario arranca vacío (alta) o con los datos del usuario (edición)
  useEffect(() => {
    if (open) {
      form.reset(
        usuario
          ? { nombre: usuario.nombre, email: usuario.email, rol: usuario.rol, password: "" }
          : { nombre: "", email: "", rol: "operador", password: "" }
      );
    }
  }, [open, usuario, form]);

  const mutation = useMutation({
    mutationFn: (v: UsuarioFormValues) =>
      esEdicion
        ? api.usuarios.update(usuario.id, { nombre: v.nombre.trim(), email: v.email.trim(), rol: v.rol })
        : api.usuarios.create({ nombre: v.nombre.trim(), email: v.email.trim(), rol: v.rol, password: v.password ?? "" }),
    onSuccess: (u) => {
      queryClient.invalidateQueries({ queryKey: ["usuarios"] });
      toast.success(esEdicion ? `Usuario ${u.nombre} actualizado` : `Usuario ${u.nombre} creado`);
      onOpenChange(false);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Error al guardar el usuario";
      // El email repetido se muestra junto al campo, el resto como aviso
      if (/email/i.test(msg)) form.setError("email", { message: msg });
      else toast.error(msg);
    },
  });

  return (
    <Dialog open={open} onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{esEdicion ? "Editar usuario" : "Nuevo usuario"}</DialogTitle>
          <DialogDescription>
            {esEdicion
              ? "Modificá los datos y el rol del usuario."
              : "El usuario podrá iniciar sesión con este email y contraseña."}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField
              control={form.control}
              name="nombre"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nombre *</FormLabel>
                  <FormControl><Input placeholder="Ej: María González" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email *</FormLabel>
                  <FormControl><Input type="email" placeholder="usuario@crunchsnacks.com.ar" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {!esEdicion && (
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Contraseña *</FormLabel>
                    <FormControl><Input type="password" autoComplete="new-password" {...field} /></FormControl>
                    <p className="text-xs text-muted-foreground">
                      Mínimo 8 caracteres, con mayúscula, minúscula, número y carácter especial.
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={form.control}
              name="rol"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Rol *</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value} disabled={esUnoMismo}>
                    <FormControl>
                      <SelectTrigger><SelectValue placeholder="Elegí un rol" /></SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          {r.label} <span className="text-muted-foreground">— {r.descripcion}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {esUnoMismo && (
                    <p className="text-xs text-muted-foreground">No podés cambiar tu propio rol.</p>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? "Guardando..." : esEdicion ? "Guardar cambios" : "Crear usuario"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ── Guard ─────────────────────────────────────────────────────────────────────

const UsuariosPage = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user && user.rol !== "administrador") {
      toast.error("No tenés permiso para acceder a Usuarios");
      navigate("/", { replace: true });
    }
  }, [user, loading, navigate]);

  if (loading || !user || user.rol !== "administrador") return null;
  return <UsuariosContent userId={user.id} />;
};

// ── Contenido ─────────────────────────────────────────────────────────────────

function UsuariosContent({ userId }: { userId: number }) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editando, setEditando] = useState<Usuario | null>(null);
  const [cambiandoEstado, setCambiandoEstado] = useState<Usuario | null>(null);

  const { data: usuarios = [], isLoading, isError, error } = useQuery({
    queryKey: ["usuarios"],
    queryFn: () => api.usuarios.getAll(),
  });

  const estadoMutation = useMutation({
    mutationFn: (u: Usuario) => api.usuarios.setActivo(u.id, !u.activo),
    onSuccess: (u) => {
      queryClient.invalidateQueries({ queryKey: ["usuarios"] });
      toast.success(u.activo ? `${u.nombre} fue reactivado` : `${u.nombre} fue dado de baja`);
      setCambiandoEstado(null);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Error al cambiar el estado");
      setCambiandoEstado(null);
    },
  });

  const abrirAlta = () => { setEditando(null); setDialogOpen(true); };
  const abrirEdicion = (u: Usuario) => { setEditando(u); setDialogOpen(true); };

  const activos = usuarios.filter((u) => u.activo).length;

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-display font-bold text-foreground">Usuarios</h1>
            <p className="mt-1 text-muted-foreground">Alta, modificación y baja de usuarios del sistema</p>
          </div>
          <Button onClick={abrirAlta}>
            <UserPlus className="h-4 w-4" />
            Nuevo usuario
          </Button>
        </div>

        {isError && (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3">
            <XCircle className="h-5 w-5 text-destructive shrink-0" />
            <p className="text-sm text-destructive">
              Error al cargar los usuarios: {error instanceof Error ? error.message : "Error del servidor"}
            </p>
          </div>
        )}

        <div className="rounded-xl border bg-card overflow-x-auto">
          <div className="border-b px-6 py-3 text-sm text-muted-foreground">
            {usuarios.length} usuarios · {activos} activos
          </div>
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="text-left px-6 py-3 font-semibold text-muted-foreground">Nombre</th>
                <th className="text-left px-6 py-3 font-semibold text-muted-foreground">Email</th>
                <th className="text-left px-6 py-3 font-semibold text-muted-foreground">Rol</th>
                <th className="text-center px-6 py-3 font-semibold text-muted-foreground">Estado</th>
                <th className="text-right px-6 py-3 font-semibold text-muted-foreground">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={5} className="px-6 py-12 text-center text-muted-foreground">Cargando...</td></tr>
              ) : usuarios.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground">
                    <Users className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    No hay usuarios
                  </td>
                </tr>
              ) : (
                usuarios.map((u) => {
                  const esUnoMismo = u.id === userId;
                  return (
                    <tr key={u.id} className={cn("border-b last:border-0 hover:bg-muted/30 transition-colors", !u.activo && "opacity-60")}>
                      <td className="px-6 py-4 font-medium text-card-foreground">
                        {u.nombre}
                        {esUnoMismo && <span className="ml-2 text-xs text-muted-foreground">(vos)</span>}
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">{u.email}</td>
                      <td className="px-6 py-4">
                        <span className={cn("inline-flex px-2.5 py-1 rounded-full text-xs font-semibold", rolBadge[u.rol])}>
                          {rolLabel[u.rol]}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className={cn(
                          "inline-flex px-2.5 py-1 rounded-full text-xs font-semibold",
                          u.activo ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"
                        )}>
                          {u.activo ? "Activo" : "Inactivo"}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Editar a ${u.nombre}`}
                            onClick={() => abrirEdicion(u)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar
                          </Button>
                          {!esUnoMismo && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={u.activo ? "text-destructive hover:text-destructive" : "text-success hover:text-success"}
                              aria-label={`${u.activo ? "Dar de baja" : "Reactivar"} a ${u.nombre}`}
                              onClick={() => setCambiandoEstado(u)}
                            >
                              {u.activo ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                              {u.activo ? "Dar de baja" : "Reactivar"}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <UsuarioDialog
        open={dialogOpen}
        usuario={editando}
        esUnoMismo={editando?.id === userId}
        onOpenChange={setDialogOpen}
      />

      {/* Confirmación de baja / reactivación */}
      <AlertDialog open={cambiandoEstado !== null} onOpenChange={(o) => !o && !estadoMutation.isPending && setCambiandoEstado(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {cambiandoEstado?.activo ? "¿Dar de baja a este usuario?" : "¿Reactivar a este usuario?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {cambiandoEstado?.activo
                ? `${cambiandoEstado?.nombre} no va a poder iniciar sesión y, si está conectado, se le cierra la sesión. Sus ventas y movimientos se conservan. Podés reactivarlo cuando quieras.`
                : `${cambiandoEstado?.nombre} va a poder volver a iniciar sesión con su contraseña de siempre.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={estadoMutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={estadoMutation.isPending}
              className={cambiandoEstado?.activo ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
              onClick={(e) => {
                e.preventDefault();
                if (cambiandoEstado) estadoMutation.mutate(cambiandoEstado);
              }}
            >
              {estadoMutation.isPending ? "Guardando..." : cambiandoEstado?.activo ? "Dar de baja" : "Reactivar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}

export default UsuariosPage;
