"use client";
import { Button } from "@/components/ui/button";
import { toggleProveedorActivo } from "@/features/proveedores/actions";
import type { Rol } from "@/lib/auth";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

export function ProveedorAcciones({
  id,
  activo,
}: {
  id: string;
  activo: boolean;
  rol: Rol;
}) {
  const [pending, start] = useTransition(),
    r = useRouter();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await toggleProveedorActivo(id, !activo);
          if (!res.ok) toast.error(res.error);
          else r.refresh();
        })
      }
    >
      {activo ? "Desactivar" : "Reactivar"}
    </Button>
  );
}
