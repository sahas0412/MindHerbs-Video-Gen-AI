export const ANIMATION_STYLES = [
  "3D Pixar / Disney Animation",
  "Studio Ghibli Anime",
  "3D Cyberpunk",
  "2D Modern Illustration",
] as const;

export type AnimationStyle = (typeof ANIMATION_STYLES)[number];

export type OutputMode = "video" | "images";

export type MotionEffect = "sparkles" | "lanterns" | "rain" | "leaves" | "dust";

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

export interface StyleOptionMeta {
  label: AnimationStyle;
  shortLabel: string;
  conciseTag: string;
  hordeModels: string[];
  badgeColor: string;
}

export const STYLE_METADATA: Record<AnimationStyle, StyleOptionMeta> = {
  "3D Pixar / Disney Animation": {
    label: "3D Pixar / Disney Animation",
    shortLabel: "3D Pixar",
    conciseTag: "3D Pixar animated movie still, vibrant cinematic lighting",
    hordeModels: [
      "Dreamshaper",
      "Deliberate",
      "Deliberate 3.0",
      "AbsoluteReality",
      "DucHaiten",
      "Edge Of Realism",
    ],
    badgeColor: "from-[#4285F4] to-[#9B72CB]",
  },
  "Studio Ghibli Anime": {
    label: "Studio Ghibli Anime",
    shortLabel: "Ghibli Anime",
    conciseTag: "Studio Ghibli hand-painted anime film still, warm light",
    hordeModels: [
      "Counterfeit",
      "AnyLoRA",
      "CamelliaMix 2.5D",
      "Anything v3",
      "DreamLikeSamKuvshinov",
      "Eimis Anime Diffusion",
    ],
    badgeColor: "from-[#10B981] to-[#4285F4]",
  },
  "3D Cyberpunk": {
    label: "3D Cyberpunk",
    shortLabel: "3D Cyberpunk",
    conciseTag: "3D futuristic cyberpunk CGI still, neon rain lighting",
    hordeModels: [
      "AbsoluteReality",
      "Deliberate 3.0",
      "Deliberate",
      "Dreamshaper",
      "Edge Of Realism",
    ],
    badgeColor: "from-[#9B72CB] to-[#4285F4]",
  },
  "2D Modern Illustration": {
    label: "2D Modern Illustration",
    shortLabel: "2D Illustration",
    conciseTag: "2D modern storybook illustration, rich clean colors",
    hordeModels: [
      "DreamLikeSamKuvshinov",
      "Dreamshaper",
      "CamelliaMix 2.5D",
      "AnyLoRA",
      "Deliberate",
    ],
    badgeColor: "from-[#4285F4] to-[#10B981]",
  },
};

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
  style: AnimationStyle;
  outputMode: OutputMode;
  characterProfile: string;
  scenes: SceneItem[];
  modelUsed: string;
}

export interface StarterPrompt {
  label: string;
  prompt: string;
  style: AnimationStyle;
}

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    label: "Moonlit Botanical Spirit",
    prompt:
      "A tiny glowing botanical spirit wearing a woven leaf cloak tends a secret midnight moon-garden and awakens sleeping starlight flowers.",
    style: "Studio Ghibli Anime",
  },
  {
    label: "Clockwork Fox Explorer",
    prompt:
      "A curious red fox in a brass aviator jacket discovers a floating clockwork library hidden beneath foggy Victorian streets.",
    style: "3D Pixar / Disney Animation",
  },
  {
    label: "Neon Origami Courier",
    prompt:
      "A young courier with a glowing emerald visor rides a hover-glider across rainy neon Tokyo rooftops to deliver a living holographic seed.",
    style: "3D Cyberpunk",
  },
  {
    label: "Europa Emerald Forest",
    prompt:
      "A lone astronaut botanist plants a single bioluminescent fern inside a crystal dome on icy Europa and watches an emerald forest bloom.",
    style: "2D Modern Illustration",
  },
];
