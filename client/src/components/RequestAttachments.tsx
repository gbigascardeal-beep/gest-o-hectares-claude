import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { ExternalLink, FileText, FileUp, Image as ImageIcon, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ACCEPTED_ATTACHMENTS, MAX_ATTACHMENT_MB, fileMime, fileToBase64, validateAttachment } from "@/lib/fileUpload";

type Attachment = { id: number; fileName: string; fileUrl: string; uploadedAt?: string | Date; userName?: string | null };

const isImage = (name: string) => /\.(jpe?g|png|webp|gif|heic)$/i.test(name);

/** Lista e envio de anexos (PDF e fotos) de uma solicitação de compra. */
export function RequestAttachments({ requestId, canEdit }: { requestId: number; canEdit: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const utils = trpc.useUtils();
  const { data: attachments = [], isLoading } = trpc.purchaseRequests.getAttachments.useQuery(requestId);
  const upload = trpc.purchaseRequests.uploadAttachment.useMutation();
  const remove = trpc.purchaseRequests.deleteAttachment.useMutation({
    onSuccess: () => {
      toast.success("Anexo removido");
      utils.purchaseRequests.getAttachments.invalidate(requestId);
      utils.purchaseRequests.getById.invalidate(requestId);
    },
    onError: (e) => toast.error(e.message),
  });

  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    for (const f of list) {
      const problem = validateAttachment(f);
      if (problem) {
        toast.error(problem);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        await upload.mutateAsync({ requestId, fileName: f.name, mimeType: fileMime(f), base64: await fileToBase64(f) });
        toast.success(`"${f.name}" anexado`);
      } catch (e: any) {
        toast.error(e?.message || `Não foi possível enviar "${f.name}"`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (inputRef.current) inputRef.current.value = "";
    utils.purchaseRequests.getAttachments.invalidate(requestId);
    utils.purchaseRequests.getById.invalidate(requestId);
  };

  return (
    <div className="space-y-4">
      {canEdit && (
        <div
          className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center hover:bg-gray-50 cursor-pointer"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void send(e.dataTransfer.files);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED_ATTACHMENTS}
            className="hidden"
            onChange={(e) => void send(e.target.files)}
          />
          {uploading > 0 ? (
            <p className="flex items-center justify-center gap-2 text-sm">
              <Loader2 className="h-5 w-5 animate-spin" /> Enviando {uploading} arquivo(s)...
            </p>
          ) : (
            <>
              <FileUp className="h-8 w-8 text-gray-400 mx-auto mb-2" />
              <p className="font-medium">Clique aqui ou arraste os arquivos</p>
              <p className="text-sm text-gray-600">PDF ou fotos (JPG, PNG, WEBP, HEIC), até {MAX_ATTACHMENT_MB} MB cada</p>
            </>
          )}
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-gray-600">Carregando anexos...</p>
      ) : (attachments as Attachment[]).length === 0 ? (
        <p className="text-sm text-gray-600 text-center py-4">Nenhum anexo.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {(attachments as Attachment[]).map((a) => (
            <li key={a.id} className="flex items-center gap-3 p-3">
              {isImage(a.fileName) ? (
                <img
                  src={a.fileUrl}
                  alt={a.fileName}
                  className="h-14 w-14 rounded object-cover border bg-gray-50"
                  loading="lazy"
                />
              ) : (
                <div className="h-14 w-14 rounded border bg-red-50 flex items-center justify-center">
                  <FileText className="h-7 w-7 text-red-700" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate flex items-center gap-1">
                  {isImage(a.fileName) && <ImageIcon className="h-4 w-4 text-gray-500" />}
                  {a.fileName}
                </p>
                <p className="text-xs text-gray-500">
                  {a.userName ? `${a.userName} · ` : ""}
                  {a.uploadedAt ? new Date(a.uploadedAt).toLocaleString("pt-BR") : ""}
                </p>
              </div>
              <Button variant="outline" size="sm" asChild>
                <a href={a.fileUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4 mr-1" /> Abrir
                </a>
              </Button>
              {canEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  title="Remover anexo"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Remover o anexo "${a.fileName}"?`)) remove.mutate(a.id);
                  }}
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
