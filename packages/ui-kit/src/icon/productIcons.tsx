import { createContext, type ReactNode, useContext } from "react";

import type { IconName } from "./icons";

export interface ProductIconGlyph {
  character: string;
  fontFamily: string;
  fontWeight?: string;
  fontStyle?: string;
}

export type ProductIconResolver = (
  name: IconName | undefined,
  codicon?: string,
) => ProductIconGlyph | null;

const ProductIconContext = createContext<ProductIconResolver | null>(null);

export function ProductIconProvider({
  resolver,
  children,
}: {
  resolver: ProductIconResolver | null;
  children: ReactNode;
}) {
  return (
    <ProductIconContext.Provider value={resolver}>
      {children}
    </ProductIconContext.Provider>
  );
}

export function useProductIconResolver(): ProductIconResolver | null {
  return useContext(ProductIconContext);
}
