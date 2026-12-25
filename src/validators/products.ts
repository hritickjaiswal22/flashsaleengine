import { z } from "zod";

export const createProductSchema = z.object({
  body: z.object({
    name: z.string().min(8, "Product must be atleast 8 character long"),
    desc: z.string().optional(),
  }),
});

export type CreateProductBody = z.infer<typeof createProductSchema>["body"];
