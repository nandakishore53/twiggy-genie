import Image from "next/image";
import { resolveFoodImage } from "@/lib/food/food-image-resolver";
import { cn } from "@/lib/utils";

interface FoodImageProps {
  dishName?: string | null;
  cuisine?: string | null;
  src?: string;
  alt?: string;
  width?: number;
  height?: number;
  fill?: boolean;
  priority?: boolean;
  sizes?: string;
  className?: string;
  imgClassName?: string;
}

/**
 * Accessible, zero-CLS food image component backed by bundled local editorial
 * photography via `resolveFoodImage`.
 */
export function FoodImage({
  dishName,
  cuisine,
  src,
  alt,
  width = 640,
  height = 480,
  fill = false,
  priority = false,
  sizes = "(max-width: 768px) 100vw, 50vw",
  className,
  imgClassName,
}: FoodImageProps) {
  const resolved = resolveFoodImage(dishName, cuisine);
  const finalSrc = src ?? resolved.src;
  const finalAlt = alt ?? resolved.alt;

  if (fill) {
    return (
      <div className={cn("relative overflow-hidden bg-[#EFF6FF]", className)}>
        <Image
          src={finalSrc}
          alt={finalAlt}
          fill
          priority={priority}
          sizes={sizes}
          className={cn("object-cover", imgClassName)}
        />
      </div>
    );
  }

  return (
    <div className={cn("overflow-hidden bg-[#EFF6FF]", className)}>
      <Image
        src={finalSrc}
        alt={finalAlt}
        width={width}
        height={height}
        priority={priority}
        sizes={sizes}
        className={cn("h-full w-full object-cover", imgClassName)}
      />
    </div>
  );
}
