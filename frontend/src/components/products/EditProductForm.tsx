import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import Input from "../input/InputField";
import TextArea from "../input/TextArea";
import Button from "../ui/button/Button";
import Label from "../form/Label";
import {
  getProductImages,
  useProductStore,
  type ProductImageRecord,
} from "../../store/productStore";
import { useCatalogStore } from "../../store/catalogStore";
import ColorMultiSelect, { type SelectedColor } from "./ColorMultiSelect";
import ColorSizeStock, {
  colorKey,
  emptyStockRow,
  type ColorStockMap,
  type StockRow,
} from "./ColorSizeStock";
import { getColorHex } from "../../constants/productColors";

const selectClassName =
  "w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm shadow-theme-xs focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

type NewImageItem = {
  id: string;
  file: File;
  preview: string;
};

type Props = { productId: string };

export default function EditProductForm({ productId }: Props) {
  const navigate = useNavigate();
  const {
    getProductById,
    updateProduct,
    selectedProduct,
    loading,
    error,
    updateSuccess,
    resetUpdateSuccess,
    clearSelectedProduct,
  } = useProductStore();
  const { categories, brands, fetchCategories, fetchBrands } = useCatalogStore();

  const [form, setForm] = useState({
    productName: "",
    description: "",
    price: "",
    discount: "",
    purchaseAmount: "",
    categoryId: "",
    brandId: "",
    note: "",
    productDetails: "",
    isReturn: false,
    isNewArrival: false,
    isBestSeller: false,
  });
  const [colors, setColors] = useState<SelectedColor[]>([]);
  // Sizes + quantity kept per color: { red: [{size:"M", quantity:3}], ... }
  const [stocks, setStocks] = useState<ColorStockMap>({});
  const [existingImages, setExistingImages] = useState<ProductImageRecord[]>(
    []
  );
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  const [newImages, setNewImages] = useState<NewImageItem[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stockErrors, setStockErrors] = useState<Record<string, string>>({});
  const [initialized, setInitialized] = useState(false);
  const newImagesRef = useRef(newImages);
  newImagesRef.current = newImages;

  useEffect(() => {
    fetchCategories();
    fetchBrands();
    getProductById(productId);
    return () => clearSelectedProduct();
  }, [productId, fetchCategories, fetchBrands, getProductById, clearSelectedProduct]);

  useEffect(() => {
    if (!selectedProduct || initialized) return;

    const categoryId =
      typeof selectedProduct.category === "object"
        ? selectedProduct.category?.id || ""
        : "";

    setForm({
      productName: selectedProduct.productName || "",
      description: selectedProduct.description || "",
      price: String(selectedProduct.price ?? ""),
      discount: String(selectedProduct.discount ?? ""),
      purchaseAmount:
        selectedProduct.purchaseAmount != null
          ? String(selectedProduct.purchaseAmount)
          : "",
      categoryId,
      brandId: selectedProduct.brand?.id || "",
      note: selectedProduct.note || "",
      productDetails: selectedProduct.productDetails || "",
      isReturn: !!selectedProduct.isReturn,
      isNewArrival: !!selectedProduct.isNewArrival,
      isBestSeller: !!selectedProduct.isBestSeller,
    });

    const toRows = (
      list: { size: string; quantity: number }[] | undefined
    ): StockRow[] =>
      list?.length
        ? list.map((s) => ({
            id: crypto.randomUUID(),
            size: s.size,
            quantity: s.quantity,
          }))
        : [emptyStockRow()];

    if (selectedProduct.colorStocks?.length) {
      // New shape: every color has its own sizes + quantities
      const loadedColors: SelectedColor[] = selectedProduct.colorStocks.map(
        (cs) => ({
          id: crypto.randomUUID(),
          name: cs.color.name,
          hex: getColorHex(cs.color.name, cs.color.hex ?? undefined),
        })
      );
      const loadedStocks: ColorStockMap = {};
      selectedProduct.colorStocks.forEach((cs) => {
        loadedStocks[colorKey(cs.color)] = toRows(cs.sizes);
      });

      setColors(loadedColors);
      setStocks(loadedStocks);
    } else {
      // Fallback for an older API response: same sizes for every color
      const fallbackColors: SelectedColor[] = selectedProduct.colors?.length
        ? selectedProduct.colors.map((c) => ({
            id: crypto.randomUUID(),
            name: c.name,
            hex: getColorHex(c.name, c.hex ?? undefined),
          }))
        : selectedProduct.color
          ? [
              {
                id: crypto.randomUUID(),
                name: selectedProduct.color,
                hex: getColorHex(selectedProduct.color),
              },
            ]
          : [];

      const fallbackStocks: ColorStockMap = {};
      fallbackColors.forEach((c) => {
        fallbackStocks[colorKey(c)] = toRows(selectedProduct.sizes);
      });

      setColors(fallbackColors);
      setStocks(fallbackStocks);
    }

    setExistingImages(getProductImages(selectedProduct));
    setInitialized(true);
  }, [selectedProduct, initialized]);

  // Give any color added while editing its own starter size row
  useEffect(() => {
    setStocks((prev) => {
      let changed = false;
      const next = { ...prev };
      colors.forEach((c) => {
        const key = colorKey(c);
        if (!next[key]) {
          next[key] = [emptyStockRow()];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [colors]);

  useEffect(() => {
    return () => {
      newImagesRef.current.forEach((item) =>
        URL.revokeObjectURL(item.preview)
      );
    };
  }, []);

  useEffect(() => {
    if (updateSuccess) {
      resetUpdateSuccess();
      navigate("/product-management");
    }
  }, [updateSuccess, navigate, resetUpdateSuccess]);

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => {
    const target = e.target;
    const { name, type } = target;
    const value =
      type === "checkbox"
        ? (target as HTMLInputElement).checked
        : target.value;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    const items: NewImageItem[] = Array.from(e.target.files).map((file) => ({
      id: crypto.randomUUID(),
      file,
      preview: URL.createObjectURL(file),
    }));
    setNewImages((prev) => [...prev, ...items]);
    e.target.value = "";
  };

  const removeExistingImage = (id: string) => {
    setExistingImages((prev) => prev.filter((img) => img.id !== id));
    if (!id.startsWith("legacy-")) {
      setRemovedImageIds((prev) => [...prev, id]);
    }
  };

  const removeNewImage = (id: string) => {
    setNewImages((prev) => {
      const item = prev.find((img) => img.id === id);
      if (item) URL.revokeObjectURL(item.preview);
      return prev.filter((img) => img.id !== id);
    });
  };

  // Returns true when the form is valid; fills both error states otherwise
  const validate = () => {
    const newErrors: Record<string, string> = {};
    const newStockErrors: Record<string, string> = {};

    if (!form.productName.trim())
      newErrors.productName = "Product name is required.";
    if (!form.description.trim())
      newErrors.description = "Description is required.";
    if (!form.price || Number(form.price) <= 0)
      newErrors.price = "Valid price is required.";
    if (!form.categoryId) newErrors.categoryId = "Category is required.";

    if (existingImages.length + newImages.length === 0) {
      newErrors.images = "At least one image is required.";
    }
    if (colors.length === 0) newErrors.colors = "Add at least one color.";

    colors.forEach((c) => {
      const key = colorKey(c);
      const rows = stocks[key] ?? [];
      const named = rows.filter((r) => r.size.trim());
      const unnamedWithQty = rows.some((r) => !r.size.trim() && r.quantity > 0);
      const sizeNames = named.map((r) => r.size.trim().toUpperCase());

      if (named.length === 0) {
        newStockErrors[key] = `Add at least one size for ${c.name}.`;
      } else if (unnamedWithQty) {
        newStockErrors[key] = "A quantity is entered without a size name.";
      } else if (new Set(sizeNames).size !== sizeNames.length) {
        newStockErrors[key] = "Each size can only appear once per color.";
      }
    });

    setErrors(newErrors);
    setStockErrors(newStockErrors);
    return (
      Object.keys(newErrors).length === 0 &&
      Object.keys(newStockErrors).length === 0
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    const colorStocks = colors.map((c) => ({
      color: { name: c.name, hex: c.hex },
      sizes: (stocks[colorKey(c)] ?? [])
        .filter((r) => r.size.trim())
        .map((r) => ({ size: r.size.trim(), quantity: r.quantity || 0 })),
    }));

    const formData = new FormData();
    formData.append("productName", form.productName.trim());
    formData.append("description", form.description.trim());
    formData.append("price", form.price);
    if (form.discount) formData.append("discount", form.discount);
    if (form.purchaseAmount)
      formData.append("costPrice", form.purchaseAmount);
    formData.append("category", JSON.stringify({ id: form.categoryId }));
    if (form.brandId) {
      formData.append("brand", JSON.stringify({ id: form.brandId }));
    }
    formData.append(
      "colors",
      JSON.stringify(colors.map(({ name, hex }) => ({ name, hex })))
    );
    if (form.note) formData.append("note", form.note);
    if (form.productDetails)
      formData.append("productDetails", form.productDetails);
    formData.append("isReturn", String(form.isReturn));
    formData.append("isNewArrival", String(form.isNewArrival));
    formData.append("isBestSeller", String(form.isBestSeller));
    // Stock per color: [{ color:{name,hex}, sizes:[{size,quantity}] }]
    formData.append("colorStocks", JSON.stringify(colorStocks));
    formData.append(
      "deletedImageIds",
      JSON.stringify(removedImageIds)
    );

    newImages.forEach((item) => formData.append("files", item.file));

    try {
      await updateProduct(productId, formData);
    } catch {
      /* store */
    }
  };

  if (!initialized && loading) {
    return <p className="text-sm text-gray-500">Loading product...</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <p className="text-sm text-error-500 rounded-lg border border-error-200 bg-error-50 px-4 py-3">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div>
          <Label>Product Name</Label>
          <Input
            name="productName"
            value={form.productName}
            onChange={handleChange}
            error={!!errors.productName}
            hint={errors.productName}
          />
        </div>
        <div>
          <Label>Category</Label>
          <select
            name="categoryId"
            value={form.categoryId}
            onChange={handleChange}
            className={selectClassName}
          >
            <option value="">Select category</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          {errors.categoryId && (
            <p className="mt-1.5 text-xs text-error-500">{errors.categoryId}</p>
          )}
        </div>
        <div>
          <Label>Brand (optional)</Label>
          <select
            name="brandId"
            value={form.brandId}
            onChange={handleChange}
            className={selectClassName}
          >
            <option value="">Select brand</option>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>Price (₹)</Label>
          <Input
            type="number"
            name="price"
            value={form.price}
            onChange={handleChange}
            error={!!errors.price}
            hint={errors.price}
          />
        </div>
        <div>
          <Label>Discount (%)</Label>
          <Input
            type="number"
            name="discount"
            value={form.discount}
            onChange={handleChange}
          />
        </div>
        <div>
          <Label>Purchase Amount (₹)</Label>
          <Input
            type="number"
            name="purchaseAmount"
            placeholder="Cost price"
            value={form.purchaseAmount}
            onChange={handleChange}
          />
        </div>
        <div className="flex items-end gap-2 pb-2">
          <input
            type="checkbox"
            id="isReturnEdit"
            name="isReturn"
            checked={form.isReturn}
            onChange={handleChange}
            className="h-4 w-4 rounded border-gray-300"
          />
          <Label htmlFor="isReturnEdit">Returnable product</Label>
        </div>
        <div className="flex items-end gap-2 pb-2">
          <input
            type="checkbox"
            id="isNewArrivalEdit"
            name="isNewArrival"
            checked={form.isNewArrival}
            onChange={handleChange}
            className="h-4 w-4 rounded border-gray-300"
          />
          <Label htmlFor="isNewArrivalEdit">Show in New Arrivals</Label>
        </div>
        <div className="flex items-end gap-2 pb-2">
          <input
            type="checkbox"
            id="isBestSellerEdit"
            name="isBestSeller"
            checked={form.isBestSeller}
            onChange={handleChange}
            className="h-4 w-4 rounded border-gray-300"
          />
          <Label htmlFor="isBestSellerEdit">Show in Best Sellers</Label>
        </div>
      </div>

      <ColorMultiSelect
        value={colors}
        onChange={setColors}
        error={errors.colors}
      />

      {/* Sizes + quantity, separately for every selected color */}
      <div>
        <ColorSizeStock
          colors={colors}
          value={stocks}
          onChange={setStocks}
          errors={stockErrors}
        />
        <p className="mt-2 text-xs text-gray-500">
          Removing a color or size here hides it on the store when you save. Past
          orders are not affected.
        </p>
      </div>

      <div>
        <Label>Description</Label>
        <TextArea
          rows={3}
          value={form.description}
          onChange={(val) => setForm((p) => ({ ...p, description: val }))}
          error={!!errors.description}
          hint={errors.description}
        />
      </div>

      <div>
        <Label>Product Details</Label>
        <TextArea
          rows={3}
          value={form.productDetails}
          onChange={(val) => setForm((p) => ({ ...p, productDetails: val }))}
        />
      </div>

      <div>
        <Label>Note</Label>
        <Input name="note" value={form.note} onChange={handleChange} />
      </div>

      <div>
        <Label>Product Images</Label>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={handleImageChange}
          className="block w-full text-sm"
        />
        {errors.images && (
          <p className="mt-1.5 text-xs text-error-500">{errors.images}</p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {existingImages.map((img) => (
            <div
              key={img.id}
              className="group relative overflow-hidden rounded-lg border dark:border-gray-700"
            >
              <img
                src={img.url}
                alt=""
                className="h-28 w-full object-cover"
              />
              <button
                type="button"
                onClick={() => removeExistingImage(img.id)}
                className="absolute right-1 top-1 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white"
              >
                Remove
              </button>
            </div>
          ))}
          {newImages.map((item) => (
            <div
              key={item.id}
              className="group relative overflow-hidden rounded-lg border dark:border-gray-700"
            >
              <img
                src={item.preview}
                alt=""
                className="h-28 w-full object-cover"
              />
              <span className="absolute left-1 top-1 rounded bg-brand-500 px-1 text-[10px] text-white">
                New
              </span>
              <button
                type="button"
                onClick={() => removeNewImage(item.id)}
                className="absolute right-1 top-1 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex gap-3 pt-2">
        <Button type="submit" disabled={loading}>
          {loading ? "Saving..." : "Update Product"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/product-management")}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}