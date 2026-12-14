export const APP_VERSION = "v3.1.0" as const;

export const GHIBLI_STYLE_LABEL = "Studio Ghibli Anime" as const;

export const GHIBLI_STYLE_PROMPT =
  "Studio Ghibli anime film frame, Hayao Miyazaki aesthetic, crisp clean cel-shaded line art, vibrant rich colors, expressive anime character design, lush detailed backgrounds, soft cinematic sunlight, high budget Japanese animated movie";

export type OutputMode = "video" | "images";

export type AspectRatio = "16:9" | "9:16";

export type MotionEffect = "sparkles" | "lanterns" | "rain" | "leaves" | "dust";

export const ANIME_HORDE_MODELS = [
  "Counterfeit",
  "AnyLoRA",
  "CamelliaMix 2.5D",
  "Anything v3",
  "DreamLikeSamKuvshinov",
  "Eimis Anime Diffusion",
];

export function getAspectDimensions(aspectRatio: AspectRatio): {
  width: number;
  height: number;
  ltxWidth: number;
  ltxHeight: number;
  hordeWidth: number;
  hordeHeight: number;
} {
  if (aspectRatio === "9:16") {
    return {
      width: 720,
      height: 1280,
      ltxWidth: 512,
      ltxHeight: 768,
      hordeWidth: 320,
      hordeHeight: 576,
    };
  }
  return {
    width: 1280,
    height: 720,
    ltxWidth: 768,
    ltxHeight: 512,
    hordeWidth: 576,
    hordeHeight: 320,
  };
}

export interface GeminiVoiceOption {
  id: string;
  label: string;
  description: string;
}

export const GEMINI_VOICES: GeminiVoiceOption[] = [
  { id: "Aoede", label: "Aoede", description: "Warm & cinematic" },
  { id: "Kore", label: "Kore", description: "Clear & expressive" },
  { id: "Puck", label: "Puck", description: "Upbeat & playful" },
  { id: "Charon", label: "Charon", description: "Deep storyteller" },
  { id: "Zephyr", label: "Zephyr", description: "Bright & gentle" },
  { id: "Fenrir", label: "Fenrir", description: "Dynamic narrator" },
];

export interface SceneItem {
  sceneNumber: number;
  narration: string;
  imagePrompt: string;
  motionEffect: MotionEffect;
  seed: number;
  imageUrl: string;
  resolvedImageUrl?: string;
  resolvedVideoUrl?: string;
  resolvedAudioUrl?: string;
  audioDurationMs?: number;
  visualSource?: string;
  videoSource?: string;
}

export interface GeneratedStoryResponse {
  title: string;
  style: typeof GHIBLI_STYLE_LABEL;
  outputMode: OutputMode;
  aspectRatio: AspectRatio;
  characterBible: string;
  characterSeed: number;
  scenes: SceneItem[];
  modelUsed: string;
}

export interface StarterPrompt {
  label: string;
  prompt: string;
}

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    label: "Moonlit Botanical Spirit",
    prompt:
      "A gentle young forest herbalist in an emerald hooded cloak tends glowing silver moon-flowers inside a hidden midnight valley.",
  },
  {
    label: "Windmill Courier Girl",
    prompt:
      "A cheerful girl in a red ribbon coat rides a brass bicycle along coastal clifftops delivering handwritten sky-letters at golden hour.",
  },
  {
    label: "Train Across Starlit Sea",
    prompt:
      "A quiet boy with round glasses and a blue satchel rides a vintage steam train gliding over shallow mirror-like ocean waters.",
  },
  {
    label: "Tea House Guardian Fox",
    prompt:
      "A spirited silver fox wearing a woven straw hat brews glowing jasmine tea inside a wooden mountain lantern house during gentle rain.",
  },
];
