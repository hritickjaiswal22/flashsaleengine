import { db } from "../db/index";
import { PostSaleBody } from "../validators/sales";
import { NewSale, sales } from "../db/schema";

export async function createSale(adminId: string, data: PostSaleBody) {
  const newSalePayload: NewSale = {
    authorId: adminId,
    endTime: data.endAt,
    originalStock: data.stockQuantity,
    productId: data.productId,
    startTime: data.startAt,
    stock: data.stockQuantity,
  };

  const [created] = await db.insert(sales).values(newSalePayload).returning({
    id: sales.id,
    stock: sales.stock,
    startTime: sales.startTime,
    endTime: sales.endTime,
    authorId: sales.authorId,
    productId: sales.productId,
  });

  return {
    sale: created,
  };
}
