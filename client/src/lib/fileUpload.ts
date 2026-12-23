export const ACCEPTED_ATTACHMENTS = "application/pdf,image/jpeg,image/png,image/webp,image/gif,image/heic,.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic";
export const MAX_ATTACHMENT_MB = 15;

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
};

/** Tipo do arquivo (alguns celulares não informam o tipo das fotos). */
export function fileMime(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME[ext] ?? "application/octet-stream";
}

export function validateAttachment(file: File): string | null {
  const mime = fileMime(file);
  if (!Object.values(EXT_MIME).includes(mime)) return `"${file.name}": envie apenas PDF ou foto (JPG, PNG, WEBP, GIF ou HEIC).`;
  if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) return `"${file.name}" é maior que ${MAX_ATTACHMENT_MB} MB.`;
  if (file.size === 0) return `"${file.name}" está vazio.`;
  return null;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Não foi possível ler o arquivo"));
    reader.readAsDataURL(file);
  });
}

export const formatBytes = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
