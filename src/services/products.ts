import { db } from "../db/index";
import { CreateProductBody } from "../validators/products";
import { Product, NewProduct, products } from "../db/schema";

export async function createProducts(data: CreateProductBody) {
  const newProductPayload: NewProduct = {
    name: data.name,
    description: data.desc,
  };

  const [created] = await db
    .insert(products)
    .values(newProductPayload)
    .returning({
      id: products.id,
      name: products.name,
      description: products.description,
    });

  return {
    product: created,
  };
}
