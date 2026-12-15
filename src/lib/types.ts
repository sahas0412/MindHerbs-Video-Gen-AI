export const APP_NAME = "MindHerbs AI Image Generator" as const;
export const APP_VERSION = "v4.1.0" as const;

export type ImageStyle = "realistic" | "ghibli" | "illustration";

export type AspectRatio = "16:9" | "9:16";

export interface ImageStyleMeta {
  id: ImageStyle;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  promptSuffix: string;
  negativePrompt: string;
}

export const IMAGE_STYLES: Record<ImageStyle, ImageStyleMeta> = {
  realistic: {
    id: "realistic",
    label: "Realistic Photo",
    shortLabel: "Realistic",
    badge: "Ultra 4K Photorealism",
    description: "True-to-life optical photography with crisp micro-textures & anatomy",
    promptSuffix:
      "ultra-detailed editorial DSLR photograph, 50mm f/1.8 optical glass, crisp natural volumetric light, intricate surface micro-textures, lifelike skin pores and natural fabric weaves, accurate symmetrical facial features and clean natural hands, rich dynamic range, tack-sharp focal clarity",
    negativePrompt:
      "anime, cartoon, illustration, painting, drawing, sketch, 3d render, cgi, plastic skin, airbrushed, uncanny, deformed hands, extra fingers, missing fingers, fused fingers, mutated limbs, disfigured face, cross-eyed, distorted, blurry, lowres, watermark, text, logo",
  },
  ghibli: {
    id: "ghibli",
    label: "Studio Ghibli",
    shortLabel: "Studio Ghibli",
    badge: "Ultra 4K Miyazaki Art",
    description: "Hand-painted theatrical anime frame with crisp ink & watercolor depth",
    promptSuffix:
      "masterwork theatrical Studio Ghibli anime cinema frame, Hayao Miyazaki art direction, crisp fine hand-inked sepia outlines, intricate gouache foliage and billowing painted clouds, expressive accurate character proportions and clean hands, luminous bounce light and film grain warmth, ultra-clean high definition",
    negativePrompt:
      "photorealistic, photograph, 3d render, cgi, ugly, deformed hands, extra fingers, extra limbs, bad anatomy, messy distorted lines, blurry, lowres, muddy colors, flat plain background, watermark, text, signature",
  },
  illustration: {
    id: "illustration",
    label: "Illustration",
    shortLabel: "Illustration",
    badge: "Ultra 4K Concept Art",
    description: "High-craft editorial illustration with razor-sharp shapes & color harmony",
    promptSuffix:
      "high-craft editorial digital concept illustration, crisp confident linework, intricate layered material detail, harmonious cinema color grading, subtle volumetric rim light, richly textured foreground and atmospheric depth, clean accurate anatomy, collector artbook finish",
    negativePrompt:
      "blurry, muddy textures, messy sketch, deformed hands, extra fingers, mutated anatomy, distorted face, generic clip art, lowres, jpeg artifacts, watermark, text, signature",
  },
};

export const IMAGE_STYLE_LIST: ImageStyleMeta[] = [
  IMAGE_STYLES.realistic,
  IMAGE_STYLES.ghibli,
  IMAGE_STYLES.illustration,
];

export const REALISTIC_HORDE_MODELS = [
  "Juggernaut XL",
  "AlbedoBase XL (SDXL)",
  "RealVisXL",
  "epiCRealism",
  "Realistic Vision",
  "CyberRealistic",
];

export const ANIME_HORDE_MODELS = [
  "Pony Diffusion XL",
  "Counterfeit",
  "AnyLoRA",
  "CamelliaMix 2.5D",
  "DucHaiten Classic Anime",
  "Elysium Anime",
];

export const ILLUSTRATION_HORDE_MODELS = [
  "DreamShaper XL",
  "AlbedoBase XL (SDXL)",
  "DreamShaper",
  "Pony Diffusion XL",
  "DreamLikeSamKuvshinov",
  "Deliberate",
];

export function getAspectDimensions(aspectRatio: AspectRatio): {
  width: number;
  height: number;
  ultra4kWidth: number;
  ultra4kHeight: number;
  cfWidth: number;
  cfHeight: number;
  zImageWidth: number;
  zImageHeight: number;
  fluxWidth: number;
  fluxHeight: number;
  hordeWidth: number;
  hordeHeight: number;
} {
  if (aspectRatio === "9:16") {
    return {
      width: 1080,
      height: 1920,
      ultra4kWidth: 2160,
      ultra4kHeight: 3840,
      cfWidth: 720,
      cfHeight: 1280,
      zImageWidth: 810,
      zImageHeight: 1440,
      fluxWidth: 576,
      fluxHeight: 1024,
      hordeWidth: 512,
      hordeHeight: 896,
    };
  }
  return {
    width: 1920,
    height: 1080,
    ultra4kWidth: 3840,
    ultra4kHeight: 2160,
    cfWidth: 1280,
    cfHeight: 720,
    zImageWidth: 1440,
    zImageHeight: 810,
    fluxWidth: 1024,
    fluxHeight: 576,
    hordeWidth: 896,
    hordeHeight: 512,
  };
}

export interface GeneratedImagePlan {
  title: string;
  style: ImageStyle;
  aspectRatio: AspectRatio;
  subjectAnchor: string;
  imagePrompt: string;
  seed: number;
  fallbackUrl: string;
  modelUsed: string;
  resolvedImageUrl?: string;
  visualSource?: string;
}

export interface StarterPrompt {
  label: string;
  style: ImageStyle;
  aspectRatio: AspectRatio;
  prompt: string;
}

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    label: "Coastal Sunrise Portrait",
    style: "realistic",
    aspectRatio: "9:16",
    prompt:
      "A candid portrait of a young traveler wearing a woven linen jacket near misty coastal cliffs at golden sunrise, natural sunlight illuminating face and eyes, shallow depth of field",
  },
  {
    label: "Botanical Ghibli Sanctum",
    style: "ghibli",
    aspectRatio: "16:9",
    prompt:
      "A gentle young forest herbalist in an emerald green cloak inspecting glowing medicinal moonflowers inside a cozy timber glasshouse overflowing with sunlit ferns and hanging vines",
  },
  {
    label: "Sky Archipelago Airship",
    style: "illustration",
    aspectRatio: "16:9",
    prompt:
      "A vibrant brass and wood sky-ship sailing past floating emerald mountain islands and waterfall temples under warm twilight clouds and glowing paper lanterns",
  },
  {
    label: "Rainy Kyoto Tea Alley",
    style: "realistic",
    aspectRatio: "9:16",
    prompt:
      "An atmospheric photograph of a historic wooden Kyoto tea house alley during gentle evening rain, warm glowing paper lanterns reflecting sharply on wet stone cobblestones",
  },
];
