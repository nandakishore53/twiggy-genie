export interface ResolvedFoodImage {
  src: string;
  alt: string;
  category: string;
  isRepresentative: true;
}

const FOOD_IMAGE_RULES: ReadonlyArray<{
  pattern: RegExp;
  src: string;
  category: string;
  alt: string;
}> = [
  {
    pattern:
      /\b(gulab\s*jamun|rasmalai|rasgulla|kheer|payasam|halwa|jalebi|laddu|ladoo|barfi|burfi|mysore\s*pak|kulfi|ice\s*cream|brownie|cake|pastry|pudding|dessert|sweet|mithai|falooda|shrikhand|modak)\b/i,
    src: "/images/food/gulab-jamun.jpg",
    category: "Desserts & Sweets",
    alt: "Representative Indian Gulab Jamun dessert served in cardamom syrup",
  },
  {
    pattern: /\b(dosa|uttapam|pesarattu)\b/i,
    src: "/images/food/masala-dosa.jpg",
    category: "South Indian",
    alt: "Representative golden masala dosa served with coconut chutney and sambar",
  },
  {
    pattern: /\b(idli|vada|pongal|upma)\b/i,
    src: "/images/food/idli-sambar.jpg",
    category: "South Indian",
    alt: "Representative steamed idlis served with sambar and coconut chutney",
  },
  {
    pattern: /\b(biryani|pulao|fried\s*rice|lemon\s*rice|rice\s*bowl)\b/i,
    src: "/images/food/biryani.jpg",
    category: "Biryani & Rice",
    alt: "Representative aromatic saffron biryani topped with caramelized onions and mint",
  },
  {
    pattern:
      /\b(pani\s*puri|golgappa|chaat|bhel|sev\s*puri|dahi\s*puri|samosa|pakora|pav\s*bhaji|vada\s*pav)\b/i,
    src: "/images/food/pani-puri.jpg",
    category: "Chaat & Snacks",
    alt: "Representative crisp pani puri platter with tangy mint and tamarind water",
  },
  {
    pattern: /\b(chole|bhature|rajma|kulcha|chana)\b/i,
    src: "/images/food/chole-bhature.jpg",
    category: "North Indian",
    alt: "Representative chole bhature served with pickled onions and lemon",
  },
  {
    pattern: /\b(paneer|tikka|kadai|makhani|malai|palak|shahi)\b/i,
    src: "/images/food/paneer-tikka.jpg",
    category: "Paneer & North Indian",
    alt: "Representative paneer masala curry garnished with cilantro alongside warm naan",
  },
];

const DEFAULT_FALLBACK: ResolvedFoodImage = {
  src: "/images/food/indian-curry.jpg",
  alt: "Representative spiced Indian curry served with steamed basmati rice",
  category: "Indian Kitchen",
  isRepresentative: true,
};

/**
 * Extensible local food-image resolver keyed by normalized dish name or cuisine.
 * Desserts always resolve to a dedicated dessert asset or neutral dessert
 * category graphic — never a savory curry photograph.
 */
export function resolveFoodImage(
  dishName?: string | null,
  cuisine?: string | null,
): ResolvedFoodImage {
  const haystack = `${dishName ?? ""} ${cuisine ?? ""}`.trim();
  if (!haystack) return DEFAULT_FALLBACK;

  // Check dish name first so "Gulab Jamun" from a "North Indian" restaurant
  // never accidentally matches a savory cuisine rule.
  const targets = [dishName?.trim() ?? "", haystack].filter(Boolean);
  for (const target of targets) {
    for (const rule of FOOD_IMAGE_RULES) {
      if (rule.pattern.test(target)) {
        return {
          src: rule.src,
          alt: dishName ? `Representative image for ${dishName}` : rule.alt,
          category: rule.category,
          isRepresentative: true,
        };
      }
    }
  }

  return {
    ...DEFAULT_FALLBACK,
    ...(dishName ? { alt: `Representative photo for ${dishName}` } : {}),
  };
}
