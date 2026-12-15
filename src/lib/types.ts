export const APP_NAME = "MindHerbs AI Image Generator" as const;
export const APP_VERSION = "v4.0.0" as const;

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
    badge: "DSLR Photorealism",
    description: "True-to-life camera photography with sharp anatomy & lighting",
    promptSuffix:
      "photorealistic DSLR photograph, 35mm f/1.8 prime lens, natural daylight, lifelike skin pores and authentic textures, natural symmetrical eyes and accurate anatomy, crisp optical clarity, realistic shadows and depth of field",
    negativePrompt:
      "anime, cartoon, illustration, painting, drawing, sketch, 3d render, cgi, plastic skin, airbrushed, uncanny, deformed hands, extra fingers, missing fingers, fused fingers, mutated limbs, disfigured face, cross-eyed, distorted, blurry, lowres, watermark, text, logo",
  },
  ghibli: {
    id: "ghibli",
    label: "Studio Ghibli",
    shortLabel: "Studio Ghibli",
    badge: "Miyazaki Anime Art",
    description: "Hand-painted anime film aesthetic with crisp ink & watercolor depth",
    promptSuffix:
      "authentic Studio Ghibli anime cinema frame, Hayao Miyazaki aesthetic, crisp clean hand-inked outlines, lush gouache and watercolor scenic backgrounds, expressive anime proportions, warm luminous clouds and golden bounce light, clean hands and faces, theatrical Japanese animated film still",
    negativePrompt:
      "photorealistic, photograph, 3d render, cgi, ugly, deformed hands, extra fingers, extra limbs, bad anatomy, messy distorted lines, blurry, lowres, muddy colors, flat plain background, watermark, text, signature",
  },
  illustration: {
    id: "illustration",
    label: "Illustration",
    shortLabel: "Illustration",
    badge: "Modern Concept Art",
    description: "Editorial digital illustration with refined shapes & rich color harmony",
    promptSuffix:
      "high-craft editorial digital concept illustration, clean confident linework and painterly brushwork, harmonious cinematic color grading, subtle glowing rim light, layered foreground and scenic depth, crisp anatomy and accurate proportions, modern artbook centerpiece",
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
  fluxWidth: number;
  fluxHeight: number;
  hordeWidth: number;
  hordeHeight: number;
} {
  if (aspectRatio === "9:16") {
    return {
      width: 720,
      height: 1280,
      fluxWidth: 576,
      fluxHeight: 1024,
      hordeWidth: 512,
      hordeHeight: 896,
    };
  }
  return {
    width: 1280,
    height: 720,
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
      "A candid portrait of a young traveler wearing a linen jacket standing near misty coastal cliffs at golden sunrise, natural sunlight on face, wind-swept hair, shallow depth of field",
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
      "An atmospheric photograph of a historic wooden Kyoto tea house alley during gentle evening rain, warm paper lanterns reflecting sharply on wet stone pavement",
  },
];
