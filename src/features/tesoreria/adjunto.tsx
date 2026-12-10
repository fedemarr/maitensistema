"use client";
import { useState } from "react";
import { toast } from "sonner";
import { prepararPdfProveedor } from "./actions";
import { createClient } from "@/lib/supabase/client";
export function AdjuntoProveedor({
  onUploaded,
}: {
  onUploaded: (path: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [name, setName] = useState("");
  return (
    <label className="grid gap-2 text-sm">
      PDF opcional (hasta 10 MB)
      <input
        type="file"
        accept="application/pdf"
        disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          try {
            const r = await prepararPdfProveedor({
              nombre: f.name,
              tamano: f.size,
              tipoMime: f.type,
            });
            if (!r.ok) {
              toast.error(r.error);
              return;
            }
            const { error } = await createClient()
              .storage.from("comprobantes-proveedor")
              .uploadToSignedUrl(r.path, r.token, f, {
                contentType: "application/pdf",
              });
            if (error) {
              toast.error("No se pudo subir el PDF.");
              return;
            }
            onUploaded(r.path);
            setName(f.name);
          } finally {
            setBusy(false);
          }
        }}
      />
      <small className="text-muted-foreground">
        {busy ? "Subiendo…" : name}
      </small>
    </label>
  );
}
