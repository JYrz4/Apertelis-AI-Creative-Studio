export const IMAGE_STYLES = {
  default: { label: "Default", description: "Juggernaut XL + Nature LoRA" },
  realistic: { label: "Realistic", description: "Juggernaut XL + Photoreal LoRA" },
  anime: { label: "Anime", description: "Pony Diffusion + Detail LoRA" },
  general: { label: "General", description: "Juggernaut XL (no LoRA)" },
} as const;

export type StylePresetId = keyof typeof IMAGE_STYLES;
export const STYLE_IDS = Object.keys(IMAGE_STYLES) as StylePresetId[];

export const IMAGE_FORMATS = [
  { label: "1:1", width: 1024, height: 1024 },
  { label: "16:9", width: 1344, height: 768 },
  { label: "9:16", width: 768, height: 1344 },
  { label: "4:3", width: 1152, height: 864 },
  { label: "3:4", width: 864, height: 1152 },
  { label: "2:1", width: 1440, height: 720 },
  { label: "1:2", width: 720, height: 1440 },
  { label: "3:2", width: 1216, height: 832 },
  { label: "2:3", width: 832, height: 1216 },
];
