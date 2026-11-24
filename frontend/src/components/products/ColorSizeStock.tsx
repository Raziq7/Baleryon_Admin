// admin: components/product/ColorSizeStock.tsx
import Input from "../input/InputField";
import Button from "../ui/button/Button";
import Label from "../form/Label";
import type { SelectedColor } from "./ColorMultiSelect";

export type StockRow = {
  id: string;
  size: string;
  quantity: number;
};

/** color name -> its size rows */
export type ColorStockMap = Record<string, StockRow[]>;

export const colorKey = (color: { name: string }) =>
  color.name.trim().toLowerCase();

export const emptyStockRow = (): StockRow => ({
  id: crypto.randomUUID(),
  size: "",
  quantity: 0,
});

export const sumRows = (rows: StockRow[] = []) =>
  rows.reduce((sum, r) => sum + (r.size.trim() ? r.quantity || 0 : 0), 0);

type Props = {
  colors: SelectedColor[];
  value: ColorStockMap;
  onChange: (next: ColorStockMap) => void;
  /** errors keyed by colorKey(color) */
  errors?: Record<string, string>;
};

export default function ColorSizeStock({
  colors,
  value,
  onChange,
  errors = {},
}: Props) {
  if (colors.length === 0) {
    return (
      <div>
        <Label>Stock by Color & Size</Label>
        <p className="rounded-lg border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          Select at least one color above, then set the size and quantity for
          each color.
        </p>
      </div>
    );
  }

  const setRows = (key: string, rows: StockRow[]) =>
    onChange({ ...value, [key]: rows });

  const updateRow = (
    key: string,
    id: string,
    field: "size" | "quantity",
    val: string | number,
  ) =>
    setRows(
      key,
      (value[key] ?? []).map((r) => (r.id === id ? { ...r, [field]: val } : r)),
    );

  const addRow = (key: string) =>
    setRows(key, [...(value[key] ?? []), emptyStockRow()]);

  const removeRow = (key: string, id: string) => {
    const rows = value[key] ?? [];
    if (rows.length === 1) return;
    setRows(
      key,
      rows.filter((r) => r.id !== id),
    );
  };

  // Copies the size names from the first color so you don't retype them
  const copySizesFromFirst = (key: string) => {
    const firstKey = colorKey(colors[0]);
    const source = (value[firstKey] ?? []).filter((r) => r.size.trim());
    if (source.length === 0) return;
    setRows(
      key,
      source.map((r) => ({ id: crypto.randomUUID(), size: r.size, quantity: 0 })),
    );
  };

  const grandTotal = colors.reduce(
    (sum, c) => sum + sumRows(value[colorKey(c)]),
    0,
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Label>Stock by Color & Size</Label>
        <span className="rounded-lg bg-gray-100 px-3 py-1 text-xs font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
          Total stock: {grandTotal}
        </span>
      </div>

      <div className="space-y-4">
        {colors.map((color, index) => {
          const key = colorKey(color);
          const rows = value[key] ?? [];
          const error = errors[key];

          return (
            <div
              key={key}
              className="rounded-xl border border-gray-200 p-4 dark:border-gray-800"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-5 w-5 rounded-full border border-gray-300"
                    style={{ backgroundColor: color.hex || "#e5e7eb" }}
                  />
                  <span className="font-medium text-gray-800 dark:text-white/90">
                    {color.name}
                  </span>
                  <span className="text-xs text-gray-500">
                    · {sumRows(rows)} in stock
                  </span>
                </div>

                <div className="flex gap-2">
                  {index > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => copySizesFromFirst(key)}
                    >
                      Copy sizes from {colors[0].name}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => addRow(key)}
                  >
                    Add Size
                  </Button>
                </div>
              </div>

              {error && <p className="mb-2 text-xs text-error-500">{error}</p>}

              <div className="space-y-3">
                {rows.map((row) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-[1fr_1fr_auto] items-end gap-3"
                  >
                    <Input
                      placeholder="Size (e.g. M)"
                      value={row.size}
                      onChange={(e) =>
                        updateRow(key, row.id, "size", e.target.value)
                      }
                    />
                    <Input
                      type="number"
                      placeholder="Quantity"
                      value={row.quantity || ""}
                      onChange={(e) =>
                        updateRow(
                          key,
                          row.id,
                          "quantity",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => removeRow(key, row.id)}
                      disabled={rows.length === 1}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}