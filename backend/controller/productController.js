import asyncHandler from "express-async-handler";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import {
  CLOUDINARY_FOLDERS,
  deleteManyFromCloudinary,
  uploadFileToCloudinary,
} from "../utils/cloudinaryUtils.js";
import { slugify, uniqueSlug } from "../utils/slugify.js";
import { createCategoryRecord } from "../utils/categoryHelpers.js";
import { createBrandRecord } from "../utils/brandHelpers.js";
import { toLegacyProduct } from "../utils/productMapper.js";

const productInclude = {
  category: true,
  brand: true,
  variants: {
    where: { isActive: true },
  },
  images: {
    orderBy: { sortOrder: "asc" },
  },
  reviews: {
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          profileImage: true,
          createdAt: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  },
};

async function resolveBrand(parsedBrand) {
  if (!parsedBrand) return null;

  if (typeof parsedBrand === "object" && parsedBrand?.id) {
    const byId = await prisma.brand.findUnique({
      where: { id: parsedBrand.id },
    });
    if (byId) return byId;
  }

  const name =
    typeof parsedBrand === "string" ? parsedBrand : parsedBrand?.name;

  if (!name) return null;

  const existing = await prisma.brand.findUnique({
    where: { name: String(name) },
  });

  if (existing) return existing;

  return createBrandRecord({ name: String(name) });
}

async function resolveCategory(parsedCategory) {
  if (typeof parsedCategory === "object" && parsedCategory?.id) {
    const byId = await prisma.category.findUnique({
      where: { id: parsedCategory.id },
    });
    if (byId) return byId;
  }

  const name =
    typeof parsedCategory === "string" ? parsedCategory : parsedCategory?.name;

  if (!name) return null;

  const existing = await prisma.category.findUnique({
    where: { name: String(name) },
  });

  if (existing) return existing;

  return createCategoryRecord({ name: String(name) });
}

// @desc    Add Product admin
// @route   POST /api/admin/product/addProduct
// =====================================================================
// backend: controller/productController.js  -- STOCK PER COLOR + SIZE
//
// What to do in your file:
//  1. REPLACE  parseSizesFromBody  with the version below
//  2. ADD      normalizeColorStocks, resolveColorStocks, serializeProduct
//  3. REPLACE  reconcileVariants, addProductController, updateProductController
//  4. In getProductsController:    products.map(toLegacyProduct)  ->  products.map(serializeProduct)
//     In getProductByIdController: toLegacyProduct(product)       ->  serializeProduct(product)
//  (the controllers below already use serializeProduct)
// =====================================================================

// ---------- 1. REPLACE ----------
function parseSizesFromBody(rawSizes) {
  let parsedSizes = [];
  try {
    parsedSizes = rawSizes ? JSON.parse(rawSizes) : [];
  } catch {
    return null;
  }

  if (
    !Array.isArray(parsedSizes) ||
    parsedSizes.some((row) => !row?.size || row.quantity == null)
  ) {
    return null;
  }

  const sizeMap = new Map();
  for (const row of parsedSizes) {
    const sizeKey = String(row.size).trim().toUpperCase();
    if (!sizeKey) continue;
    sizeMap.set(sizeKey, {
      size: String(row.size).trim(),
      // never store negative / fractional stock
      quantity: Math.max(0, Math.floor(Number(row.quantity) || 0)),
    });
  }

  return Array.from(sizeMap.values());
}

// ---------- 2. ADD ----------

// Body field `colorStocks` (JSON):
//   [{ color: { name, hex }, sizes: [{ size, quantity }] }, ...]
// Returns: [{ name, hex, sizes: [{ size, quantity }] }]  or null if invalid.
function normalizeColorStocks(raw) {
  let parsed;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const colorMap = new Map();

  for (const entry of parsed) {
    const colorObj =
      typeof entry?.color === "string"
        ? { name: entry.color, hex: null }
        : entry?.color;

    const name = String(colorObj?.name ?? "").trim();
    if (!name) return null;

    const sizes = parseSizesFromBody(JSON.stringify(entry?.sizes ?? []));
    if (!sizes || sizes.length === 0) return null;

    const key = name.toLowerCase();
    if (!colorMap.has(key)) {
      colorMap.set(key, {
        name,
        hex: colorObj?.hex ? String(colorObj.hex).trim() : null,
        sizes,
      });
    }
  }

  return Array.from(colorMap.values());
}

// New clients send `colorStocks`. Old clients (sizes + colors, same qty for
// every color) still work through the fallback.
function resolveColorStocks(body) {
  if (body.colorStocks) return normalizeColorStocks(body.colorStocks);

  const sizes = parseSizesFromBody(body.sizes);
  if (!sizes || sizes.length === 0) return null;

  return parseColorsFromBody(body).map((c) => ({ ...c, sizes }));
}

// Adds `colorStocks` (per-color matrix) and a size total to the legacy shape.
function serializeProduct(product) {
  const legacy = toLegacyProduct(product);
  const variants = product.variants ?? [];

  const byColor = new Map();
  const sizeTotals = new Map();
  let totalStock = 0;

  for (const v of variants) {
    const colorName = v.color ?? "default";
    const colorKey = colorName.toLowerCase();

    if (!byColor.has(colorKey)) {
      byColor.set(colorKey, {
        color: { name: colorName, hex: v.colorHex ?? null },
        sizes: [],
      });
    }
    const qty = Math.max(0, v.stock ?? 0);
    byColor.get(colorKey).sizes.push({
      variantId: v.id,
      size: v.size ?? "",
      quantity: qty,
    });

    const sizeKey = String(v.size ?? "").toUpperCase();
    const prev = sizeTotals.get(sizeKey) ?? { size: v.size ?? "", quantity: 0 };
    sizeTotals.set(sizeKey, { ...prev, quantity: prev.quantity + qty });
    totalStock += qty;
  }

  return {
    ...legacy,
    colorStocks: Array.from(byColor.values()),
    // `sizes` is now the TOTAL per size across all colors
    sizes: Array.from(sizeTotals.values()),
    totalStock,
  };
}

// ---------- 3a. REPLACE ----------
// Reconciles variants against the color -> size -> stock matrix.
// Existing variants (matched by color+size) are updated in place so their
// id/sku survive; variants no longer present are deactivated, not deleted
// (CartItem / InventoryLog / OrderItem reference them).
async function reconcileVariants(
  tx,
  productId,
  slug,
  colorStocks,
  numericPrice,
  salePrice,
) {
  const currentVariants = await tx.productVariant.findMany({
    where: { productId },
  });
  const byKey = new Map(
    currentVariants.map((v) => [variantKey(v.color, v.size), v]),
  );
  const matchedIds = new Set();

  for (const colorItem of colorStocks) {
    const colorSlug = slugify(String(colorItem.name)).slice(0, 20) || "default";

    for (const row of colorItem.sizes) {
      const existing = byKey.get(variantKey(colorItem.name, row.size));
      const priceData = {
        price: new Prisma.Decimal(numericPrice),
        salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
      };

      if (existing) {
        await tx.productVariant.update({
          where: { id: existing.id },
          data: {
            stock: row.quantity, // this color + size only
            ...priceData,
            colorHex: colorItem.hex ? String(colorItem.hex).slice(0, 7) : null,
            isActive: true,
          },
        });
        matchedIds.add(existing.id);
      } else {
        const baseSku = `${slug}-${colorSlug}-${String(row.size).trim().replace(/\s+/g, "-")}`;
        const sku = await generateUniqueSku(tx, baseSku);
        const created = await tx.productVariant.create({
          data: {
            productId,
            sku,
            color: String(colorItem.name).slice(0, 50),
            colorHex: colorItem.hex ? String(colorItem.hex).slice(0, 7) : null,
            size: String(row.size).trim(),
            stock: row.quantity,
            ...priceData,
            isActive: true,
          },
        });
        matchedIds.add(created.id);
      }
    }
  }

  const staleIds = currentVariants
    .filter((v) => !matchedIds.has(v.id))
    .map((v) => v.id);

  if (staleIds.length) {
    await tx.productVariant.updateMany({
      where: { id: { in: staleIds } },
      data: { isActive: false, stock: 0 },
    });
  }
}

// ---------- 3b. REPLACE ----------
// @desc    Add Product admin
// @route   POST /api/admin/product/addProduct
export const addProductController = asyncHandler(async (req, res) => {
  const { productName, description, price, category } = req.body;

  if (!productName || !description || !price) {
    return res.status(400).json({
      message: "Please provide product name, description, and price",
    });
  }

  const numericPrice = Number(price);
  if (isNaN(numericPrice) || numericPrice <= 0) {
    return res.status(400).json({
      message: "Price must be a valid number greater than 0",
    });
  }

  if (!category) {
    return res.status(400).json({ message: "Please provide a category" });
  }

  let parsedCategory = category;
  if (typeof category === "string") {
    try {
      parsedCategory = JSON.parse(category);
    } catch {
      parsedCategory = { name: category };
    }
  }

  // Validate stock BEFORE uploading images, so a bad request doesn't leave
  // orphaned files in Cloudinary
  const colorStocks = resolveColorStocks(req.body);
  if (!colorStocks) {
    return res.status(400).json({
      message:
        "Invalid stock data. Each color needs at least one size with a quantity.",
    });
  }

  if (!req.files?.length) {
    return res.status(400).json({ message: "Please provide an image" });
  }

  const discount = Number(req.body.discount) || 0;
  const salePrice = discount > 0 ? numericPrice * (1 - discount / 100) : null;

  const costPrice = req.body.costPrice ? Number(req.body.costPrice) : null;
  if (req.body.costPrice && (isNaN(costPrice) || costPrice < 0)) {
    return res.status(400).json({
      message: "Purchase amount must be a valid number",
    });
  }

  let imageUrls = [];
  try {
    for (const file of req.files) {
      const imageUrl = await uploadFileToCloudinary(
        file,
        CLOUDINARY_FOLDERS.PRODUCTS,
      );
      imageUrls.push(imageUrl);
    }
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  const categoryRecord = await resolveCategory(parsedCategory);

  let parsedBrand = req.body.brand;
  if (typeof parsedBrand === "string" && parsedBrand) {
    try {
      parsedBrand = JSON.parse(parsedBrand);
    } catch {
      parsedBrand = { name: parsedBrand };
    }
  }
  const brandRecord = await resolveBrand(parsedBrand);

  const slug = await uniqueSlug(prisma, productName);

  // One variant per color + size, each with its OWN stock
  const variantCreates = [];
  let variantIndex = 0;
  for (const colorItem of colorStocks) {
    const colorSlug = slugify(String(colorItem.name)).slice(0, 20) || "default";
    for (const row of colorItem.sizes) {
      variantCreates.push({
        sku: `${slug}-${colorSlug}-${String(row.size).replace(/\s+/g, "-")}-${variantIndex++}`.slice(
          0,
          100,
        ),
        color: String(colorItem.name).slice(0, 50),
        colorHex: colorItem.hex ? String(colorItem.hex).slice(0, 7) : null,
        size: String(row.size),
        stock: row.quantity,
        price: new Prisma.Decimal(numericPrice),
        salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
      });
    }
  }

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        title: productName,
        slug,
        description,
        productDetails: req.body.productDetails || null,
        shortDescription: req.body.note || "",
        note: req.body.note || "",
        basePrice: new Prisma.Decimal(numericPrice),
        salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
        costPrice: costPrice != null ? new Prisma.Decimal(costPrice) : null,
        discountPercent: discount > 0 ? new Prisma.Decimal(discount) : null,
        isReturnable:
          req.body.isReturn === true || req.body.isReturn === "true",
        isNewArrival:
          req.body.isNewArrival === true || req.body.isNewArrival === "true",
        isBestSeller:
          req.body.isBestSeller === true || req.body.isBestSeller === "true",
        categoryId: categoryRecord?.id,
        brandId: brandRecord?.id ?? null,
        variants: {
          create: variantCreates,
        },
        images: {
          create: imageUrls.map((url, index) => ({
            imageUrl: url,
            isPrimary: index === 0,
            sortOrder: index,
          })),
        },
      },
      include: productInclude,
    });

    return created;
  });

  res.status(201).json({
    message: "Product added successfully",
    product: serializeProduct(product),
  });
});

// ---------- 3c. REPLACE ----------
// @desc    Update product
// @route   PUT /api/admin/product/updateProduct/:id
export const updateProductController = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { productName, description, price, category } = req.body;

  const existing = await prisma.product.findUnique({
    where: { id },
    include: productInclude,
  });

  if (!existing) {
    return res.status(404).json({ message: "Product not found" });
  }

  if (!productName?.trim() || !description?.trim() || !price) {
    return res.status(400).json({
      message: "Please provide product name, description, and price",
    });
  }

  const numericPrice = Number(price);
  if (isNaN(numericPrice) || numericPrice <= 0) {
    return res.status(400).json({
      message: "Price must be a valid number greater than 0",
    });
  }

  let parsedCategory = category;
  if (typeof category === "string") {
    try {
      parsedCategory = JSON.parse(category);
    } catch {
      parsedCategory = { name: category };
    }
  }

  const categoryRecord = parsedCategory
    ? await resolveCategory(parsedCategory)
    : existing.category;

  let parsedBrand = req.body.brand;
  if (typeof parsedBrand === "string" && parsedBrand) {
    try {
      parsedBrand = JSON.parse(parsedBrand);
    } catch {
      parsedBrand = { name: parsedBrand };
    }
  }
  const brandRecord =
    parsedBrand !== undefined
      ? await resolveBrand(parsedBrand)
      : existing.brand;

  const colorStocks = resolveColorStocks(req.body);
  if (!colorStocks) {
    return res.status(400).json({
      message:
        "Invalid stock data. Each color needs at least one size with a quantity.",
    });
  }

  const discount = Number(req.body.discount) || 0;
  const salePrice = discount > 0 ? numericPrice * (1 - discount / 100) : null;

  const costPrice = req.body.costPrice ? Number(req.body.costPrice) : null;
  if (req.body.costPrice && (isNaN(costPrice) || costPrice < 0)) {
    return res.status(400).json({
      message: "Purchase amount must be a valid number",
    });
  }

  const deletedImageIds = parseDeletedImageIds(req.body.deletedImageIds);
  const imagesToRemove = existing.images.filter((img) =>
    deletedImageIds.includes(img.id),
  );

  const remainingImages = existing.images.filter(
    (img) => !deletedImageIds.includes(img.id),
  );
  const remainingImageCount = remainingImages.length + (req.files?.length || 0);

  if (remainingImageCount < 1) {
    return res.status(400).json({
      message: "Product must have at least one image",
    });
  }

  await deleteManyFromCloudinary(imagesToRemove.map((img) => img.imageUrl));

  let newImageUrls = [];
  if (req.files?.length) {
    try {
      for (const file of req.files) {
        const imageUrl = await uploadFileToCloudinary(
          file,
          CLOUDINARY_FOLDERS.PRODUCTS,
        );
        newImageUrls.push(imageUrl);
      }
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }
  }

  const slug =
    existing.title === productName.trim()
      ? existing.slug
      : await uniqueSlug(prisma, productName.trim(), "product");

  const product = await prisma.$transaction(async (tx) => {
    if (deletedImageIds.length) {
      await tx.productImage.deleteMany({
        where: { id: { in: deletedImageIds }, productId: id },
      });
    }

    const maxSort = remainingImages.reduce(
      (max, img) => Math.max(max, img.sortOrder ?? 0),
      -1,
    );

    if (newImageUrls.length) {
      await tx.productImage.createMany({
        data: newImageUrls.map((url, index) => ({
          productId: id,
          imageUrl: url,
          isPrimary: remainingImages.length === 0 && index === 0,
          sortOrder: maxSort + 1 + index,
        })),
      });
    }

    await reconcileVariants(tx, id, slug, colorStocks, numericPrice, salePrice);

    return tx.product.update({
      where: { id },
      data: {
        title: productName.trim(),
        slug,
        description,
        productDetails: req.body.productDetails || null,
        shortDescription: req.body.note || "",
        note: req.body.note || "",
        basePrice: new Prisma.Decimal(numericPrice),
        salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
        costPrice: costPrice != null ? new Prisma.Decimal(costPrice) : null,
        discountPercent: discount > 0 ? new Prisma.Decimal(discount) : null,
        isReturnable:
          req.body.isReturn === true || req.body.isReturn === "true",
        isNewArrival:
          req.body.isNewArrival === true || req.body.isNewArrival === "true",
        isBestSeller:
          req.body.isBestSeller === true || req.body.isBestSeller === "true",
        categoryId: categoryRecord?.id ?? null,
        brandId: brandRecord?.id ?? null,
      },
      include: productInclude,
    });
  });

  res.status(200).json({
    message: "Product updated successfully",
    product: serializeProduct(product),
  });
});

// @desc    Get paginated list of products
// @route   GET /api/admin/product/getProducts
export const getProductsController = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const [products, totalProducts] = await Promise.all([
    prisma.product.findMany({
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: productInclude,
    }),
    prisma.product.count(),
  ]);

  res.status(200).json({
    products: products.map(toLegacyProduct),
    pageNo: page,
    totalPages: Math.ceil(totalProducts / limit) || 1,
    totalProducts,
  });
});

// @desc    Get product details by ID
// @route   GET /api/admin/product/productDetails
export const getProductByIdController = asyncHandler(async (req, res) => {
  const { id } = req.query;

  if (!id) {
    return res.status(400).json({ message: "Product id is required" });
  }

  const product = await prisma.product.findUnique({
    where: { id },
    include: productInclude,
  });

  if (!product) {
    return res.status(404).json({ message: "Product not found" });
  }
  console.log(product, "productproductproductproductproductproductproduct");

  res.status(200).json({ product: toLegacyProduct(product) });
});

function parseDeletedImageIds(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

// function parseSizesFromBody(rawSizes) {
//   let parsedSizes = [];
//   try {
//     parsedSizes = rawSizes ? JSON.parse(rawSizes) : [];
//   } catch {
//     return null;
//   }

//   if (
//     !Array.isArray(parsedSizes) ||
//     parsedSizes.some((row) => !row?.size || row.quantity == null)
//   ) {
//     return null;
//   }

//   const sizeMap = new Map();
//   for (const row of parsedSizes) {
//     const sizeKey = String(row.size).trim().toUpperCase();
//     if (!sizeKey) continue;
//     sizeMap.set(sizeKey, {
//       size: String(row.size).trim(),
//       quantity: Number(row.quantity) || 0,
//     });
//   }

//   return Array.from(sizeMap.values());
// }

function parseColorsFromBody(body) {
  const colorsRaw = body.colors ?? body.color;
  let parsedColors = [];

  if (colorsRaw) {
    try {
      const parsed =
        typeof colorsRaw === "string" ? JSON.parse(colorsRaw) : colorsRaw;
      if (Array.isArray(parsed)) {
        parsedColors = parsed
          .map((item) =>
            typeof item === "string"
              ? { name: item, hex: null }
              : { name: item?.name, hex: item?.hex ?? null },
          )
          .filter((item) => item.name);
      } else if (typeof parsed === "string") {
        parsedColors = [{ name: parsed, hex: null }];
      }
    } catch {
      if (typeof colorsRaw === "string" && colorsRaw.trim()) {
        parsedColors = [{ name: colorsRaw.trim(), hex: null }];
      }
    }
  }

  if (parsedColors.length === 0) {
    parsedColors = [{ name: "default", hex: null }];
  }

  const colorMap = new Map();
  for (const color of parsedColors) {
    const name = String(color.name).trim();
    if (!name) continue;
    const hex = color.hex ? String(color.hex).trim() : null;
    const key = `${name.toLowerCase()}|${hex || ""}`;
    if (!colorMap.has(key)) {
      colorMap.set(key, { name, hex });
    }
  }

  return Array.from(colorMap.values());
}

function variantKey(color, size) {
  return `${String(color).trim().toLowerCase()}|${String(size).trim().toUpperCase()}`;
}

async function generateUniqueSku(tx, base) {
  let candidate = base.slice(0, 100);
  let suffix = 0;

  // eslint-disable-next-line no-await-in-loop
  while (await tx.productVariant.findUnique({ where: { sku: candidate } })) {
    suffix += 1;
    const suffixStr = `-${suffix}`;
    candidate = `${base.slice(0, 100 - suffixStr.length)}${suffixStr}`;
  }

  return candidate;
}

// Reconciles a product's variants against the desired color/size matrix
// instead of deleting and recreating them. Existing variants (matched by
// color+size) are updated in place so their id/sku survive; variants no
// longer present are deactivated rather than deleted. Hard-deleting is
// unsafe here: CartItem/InventoryLog hold required FKs to ProductVariant
// with no onDelete override, so Prisma defaults to Restrict and the delete
// throws whenever a variant is referenced by a cart or stock log, and
// OrderItem's optional FK defaults to SetNull, silently erasing historical
// order data for variants that DO get deleted.
// async function reconcileVariants(
//   tx,
//   productId,
//   slug,
//   parsedColors,
//   parsedSizes,
//   numericPrice,
//   salePrice,
// ) {
//   const currentVariants = await tx.productVariant.findMany({
//     where: { productId },
//   });
//   const byKey = new Map(
//     currentVariants.map((v) => [variantKey(v.color, v.size), v]),
//   );
//   const matchedIds = new Set();

//   for (const colorItem of parsedColors) {
//     const colorSlug = slugify(String(colorItem.name)).slice(0, 20) || "default";
//     for (const row of parsedSizes) {
//       const existing = byKey.get(variantKey(colorItem.name, row.size));

//       if (existing) {
//         await tx.productVariant.update({
//           where: { id: existing.id },
//           data: {
//             stock: Number(row.quantity) || 0,
//             price: new Prisma.Decimal(numericPrice),
//             salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
//             colorHex: colorItem.hex ? String(colorItem.hex).slice(0, 7) : null,
//             isActive: true,
//           },
//         });
//         matchedIds.add(existing.id);
//       } else {
//         const baseSku = `${slug}-${colorSlug}-${String(row.size).trim()}`;
//         const sku = await generateUniqueSku(tx, baseSku);
//         const created = await tx.productVariant.create({
//           data: {
//             productId,
//             sku,
//             color: String(colorItem.name).slice(0, 50),
//             colorHex: colorItem.hex ? String(colorItem.hex).slice(0, 7) : null,
//             size: String(row.size).trim(),
//             stock: Number(row.quantity) || 0,
//             price: new Prisma.Decimal(numericPrice),
//             salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
//             isActive: true,
//           },
//         });
//         matchedIds.add(created.id);
//       }
//     }
//   }

//   const staleIds = currentVariants
//     .filter((v) => !matchedIds.has(v.id))
//     .map((v) => v.id);

//   if (staleIds.length) {
//     await tx.productVariant.updateMany({
//       where: { id: { in: staleIds } },
//       data: { isActive: false, stock: 0 },
//     });
//   }
// }

// @desc    Update product
// @route   PUT /api/admin/product/updateProduct/:id
// export const updateProductController = asyncHandler(async (req, res) => {
//   const { id } = req.params;
//   const { productName, description, price, category, sizes } = req.body;

//   const existing = await prisma.product.findUnique({
//     where: { id },
//     include: productInclude,
//   });

//   if (!existing) {
//     return res.status(404).json({ message: "Product not found" });
//   }

//   if (!productName?.trim() || !description?.trim() || !price) {
//     return res.status(400).json({
//       message: "Please provide product name, description, and price",
//     });
//   }

//   const numericPrice = Number(price);
//   if (isNaN(numericPrice) || numericPrice <= 0) {
//     return res.status(400).json({
//       message: "Price must be a valid number greater than 0",
//     });
//   }

//   let parsedCategory = category;
//   if (typeof category === "string") {
//     try {
//       parsedCategory = JSON.parse(category);
//     } catch {
//       parsedCategory = { name: category };
//     }
//   }

//   const categoryRecord = parsedCategory
//     ? await resolveCategory(parsedCategory)
//     : existing.category;

//   let parsedBrand = req.body.brand;
//   if (typeof parsedBrand === "string" && parsedBrand) {
//     try {
//       parsedBrand = JSON.parse(parsedBrand);
//     } catch {
//       parsedBrand = { name: parsedBrand };
//     }
//   }
//   const brandRecord =
//     parsedBrand !== undefined
//       ? await resolveBrand(parsedBrand)
//       : existing.brand;

//   const parsedSizes = parseSizesFromBody(sizes);
//   if (!parsedSizes || parsedSizes.length === 0) {
//     return res.status(400).json({
//       message:
//         "Invalid sizes format. Each size must include size and quantity.",
//     });
//   }

//   const discount = Number(req.body.discount) || 0;
//   const salePrice = discount > 0 ? numericPrice * (1 - discount / 100) : null;

//   const costPrice = req.body.costPrice ? Number(req.body.costPrice) : null;
//   if (req.body.costPrice && (isNaN(costPrice) || costPrice < 0)) {
//     return res.status(400).json({
//       message: "Purchase amount must be a valid number",
//     });
//   }

//   const deletedImageIds = parseDeletedImageIds(req.body.deletedImageIds);
//   const imagesToRemove = existing.images.filter((img) =>
//     deletedImageIds.includes(img.id),
//   );

//   const remainingImages = existing.images.filter(
//     (img) => !deletedImageIds.includes(img.id),
//   );
//   const remainingImageCount = remainingImages.length + (req.files?.length || 0);

//   if (remainingImageCount < 1) {
//     return res.status(400).json({
//       message: "Product must have at least one image",
//     });
//   }

//   await deleteManyFromCloudinary(imagesToRemove.map((img) => img.imageUrl));

//   let newImageUrls = [];
//   if (req.files?.length) {
//     try {
//       for (const file of req.files) {
//         const imageUrl = await uploadFileToCloudinary(
//           file,
//           CLOUDINARY_FOLDERS.PRODUCTS,
//         );
//         newImageUrls.push(imageUrl);
//       }
//     } catch (error) {
//       return res.status(400).json({ message: error.message });
//     }
//   }

//   const slug =
//     existing.title === productName.trim()
//       ? existing.slug
//       : await uniqueSlug(prisma, productName.trim(), "product");

//   const parsedColors = parseColorsFromBody(req.body);

//   const product = await prisma.$transaction(async (tx) => {
//     if (deletedImageIds.length) {
//       await tx.productImage.deleteMany({
//         where: { id: { in: deletedImageIds }, productId: id },
//       });
//     }

//     const maxSort = remainingImages.reduce(
//       (max, img) => Math.max(max, img.sortOrder ?? 0),
//       -1,
//     );

//     if (newImageUrls.length) {
//       await tx.productImage.createMany({
//         data: newImageUrls.map((url, index) => ({
//           productId: id,
//           imageUrl: url,
//           isPrimary: remainingImages.length === 0 && index === 0,
//           sortOrder: maxSort + 1 + index,
//         })),
//       });
//     }

//     await reconcileVariants(
//       tx,
//       id,
//       slug,
//       parsedColors,
//       parsedSizes,
//       numericPrice,
//       salePrice,
//     );

//     return tx.product.update({
//       where: { id },
//       data: {
//         title: productName.trim(),
//         slug,
//         description,
//         productDetails: req.body.productDetails || null,
//         shortDescription: req.body.note || "",
//         note: req.body.note || "",
//         basePrice: new Prisma.Decimal(numericPrice),
//         salePrice: salePrice != null ? new Prisma.Decimal(salePrice) : null,
//         costPrice: costPrice != null ? new Prisma.Decimal(costPrice) : null,
//         discountPercent: discount > 0 ? new Prisma.Decimal(discount) : null,
//         isReturnable:
//           req.body.isReturn === true || req.body.isReturn === "true",
//         isNewArrival:
//           req.body.isNewArrival === true || req.body.isNewArrival === "true",
//         isBestSeller:
//           req.body.isBestSeller === true || req.body.isBestSeller === "true",
//         categoryId: categoryRecord?.id ?? null,
//         brandId: brandRecord?.id ?? null,
//       },
//       include: productInclude,
//     });
//   });

//   res.status(200).json({
//     message: "Product updated successfully",
//     product: toLegacyProduct(product),
//   });
// });

// @desc    Delete product
// @route   DELETE /api/admin/product/deleteProduct/:id

export const deleteProductController = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const product = await prisma.product.findUnique({
    where: { id },
    include: { images: true },
  });

  if (!product) {
    return res.status(404).json({ message: "Product not found" });
  }

  await deleteManyFromCloudinary(product.images.map((img) => img.imageUrl));
  await prisma.product.delete({ where: { id } });

  res.status(200).json({ message: "Product deleted successfully" });
});
