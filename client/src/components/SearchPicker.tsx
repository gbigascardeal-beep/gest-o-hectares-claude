import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SearchPickerOption = {
  value: string;
  label: string;
  /** texto pequeno à direita (ex.: CNPJ, cidade) */
  hint?: string;
  /** palavras extras usadas na pesquisa (ex.: nome fantasia, CNPJ sem pontos) */
  keywords?: string;
};

type SearchPickerProps = {
  options: SearchPickerOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
};

const normalize = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * Lista com pesquisa sempre fixa no topo; só a lista rola e a altura se ajusta à tela.
 */
export function SearchPicker({
  options,
  value,
  onChange,
  placeholder = "Selecione",
  searchPlaceholder = "Pesquisar...",
  emptyText = "Nada encontrado.",
  disabled,
  className,
}: SearchPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const sorted = useMemo(
    () => [...options].sort((a, b) => a.label.localeCompare(b.label, "pt-BR")),
    [options]
  );
  const filtered = useMemo(() => {
    const words = normalize(search.trim()).split(/\s+/).filter(Boolean);
    if (!words.length) return sorted;
    return sorted.filter((o) => {
      const hay = normalize(`${o.label} ${o.hint ?? ""} ${o.keywords ?? ""}`);
      return words.every((w) => hay.includes(w));
    });
  }, [sorted, search]);

  const selected = options.find((o) => o.value === value);
  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setSearch("");
  };

  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", className)}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={4}
        collisionPadding={12}
        className="p-0 w-[var(--radix-popover-trigger-width)] min-w-[300px] overflow-hidden"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.querySelector("input")?.focus();
        }}
      >
        <div className="flex flex-col max-h-[min(440px,var(--radix-popover-content-available-height,60vh))]">
          <div className="flex items-center gap-2 border-b px-3 py-2 bg-popover shrink-0">
            <Search className="h-4 w-4 shrink-0 opacity-60" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (filtered.length === 1) choose(filtered[0].value);
                }
              }}
              placeholder={searchPlaceholder}
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="px-3 py-1 text-xs text-muted-foreground border-b shrink-0">
            {filtered.length} de {options.length}
          </div>
          <div className="overflow-y-auto overscroll-contain p-1" role="listbox">
            {filtered.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              filtered.map((o) => {
                const isSelected = o.value === value;
                return (
                  <button
                    type="button"
                    key={o.value}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => choose(o.value)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground",
                      isSelected && "bg-accent/60"
                    )}
                  >
                    <Check className={cn("h-4 w-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                    <span className="flex-1">{o.label}</span>
                    {o.hint && <span className="text-xs text-muted-foreground text-right">{o.hint}</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Opções de fornecedor: razão social, com nome fantasia, CNPJ e cidade para pesquisar. */
export function supplierOptions(suppliers: any[]): SearchPickerOption[] {
  return (suppliers || []).map((s: any) => {
    const name = String(s.companyName ?? s.company_name ?? "").trim() || `Fornecedor #${s.id}`;
    const trade = String(s.tradeName ?? s.trade_name ?? "").trim();
    const cnpj = String(s.cnpj ?? "");
    const city = [s.city, s.state].filter(Boolean).join("/");
    return {
      value: String(s.id),
      label: trade && trade.toLowerCase() !== name.toLowerCase() ? `${name} (${trade})` : name,
      hint: city || undefined,
      keywords: `${cnpj} ${cnpj.replace(/\D/g, "")} ${trade}`,
    };
  });
}

export function costCenterOptions(centers: any[]): SearchPickerOption[] {
  return (centers || []).map((c: any) => ({
    value: String(c.id),
    label: String(c.name ?? `Centro #${c.id}`),
    keywords: String(c.description ?? ""),
  }));
}
