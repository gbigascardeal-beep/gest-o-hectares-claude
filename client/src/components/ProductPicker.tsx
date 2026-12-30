import { useMemo, useState } from "react";
import { formatQty } from "@shared/quantity";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type PickerProduct = { id: number; description: string; currentQuantity?: number };

type ProductPickerProps = {
  products: PickerProduct[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  showStock?: boolean;
  disabled?: boolean;
};

const normalize = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * Seleção de produto com a barra de pesquisa sempre fixa no topo.
 * Só a lista de produtos (abaixo da pesquisa) rola.
 */
export function ProductPicker({
  products,
  value,
  onChange,
  placeholder = "Selecione um produto",
  showStock = false,
  disabled,
}: ProductPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const sorted = useMemo(
    () => [...products].sort((a, b) => a.description.localeCompare(b.description, "pt-BR")),
    [products]
  );

  const filtered = useMemo(() => {
    const words = normalize(search.trim()).split(/\s+/).filter(Boolean);
    if (words.length === 0) return sorted;
    return sorted.filter((p) => {
      const hay = normalize(`${p.description} #${p.id} ${p.id}`);
      return words.every((w) => hay.includes(w));
    });
  }, [sorted, search]);

  const selected = products.find((p) => String(p.id) === value);
  const label = (p: PickerProduct) =>
    showStock && p.currentQuantity !== undefined
      ? `${p.description} (Estoque: ${formatQty(p.currentQuantity)})`
      : p.description;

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
          className="w-full justify-between font-normal"
        >
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? label(selected) : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={4}
        collisionPadding={12}
        className="p-0 w-[var(--radix-popover-trigger-width)] min-w-[280px] overflow-hidden"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.querySelector("input")?.focus();
        }}
      >
        <div className="flex flex-col max-h-[min(420px,var(--radix-popover-content-available-height,60vh))]">
          {/* Barra de pesquisa fixa */}
          <div className="flex items-center gap-2 border-b px-3 py-2 bg-popover shrink-0">
            <Search className="h-4 w-4 shrink-0 opacity-60" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (filtered.length === 1) {
                    onChange(String(filtered[0].id));
                    setOpen(false);
                    setSearch("");
                  }
                }
              }}
              placeholder="Pesquisar produto (nome ou código)"
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="px-3 py-1 text-xs text-muted-foreground border-b shrink-0">
            {filtered.length} produto{filtered.length === 1 ? "" : "s"}
          </div>
          {/* Só esta parte rola */}
          <div className="overflow-y-auto overscroll-contain p-1" role="listbox">
            {filtered.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</p>
            ) : (
              filtered.map((p) => {
                const isSelected = String(p.id) === value;
                return (
                  <button
                    type="button"
                    key={p.id}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(String(p.id));
                      setOpen(false);
                      setSearch("");
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground",
                      isSelected && "bg-accent/60"
                    )}
                  >
                    <Check className={cn("h-4 w-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                    <span className="flex-1">{label(p)}</span>
                    <span className="text-xs text-muted-foreground">#{p.id}</span>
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
