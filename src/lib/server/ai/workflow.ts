import basePlate from "../../../../workflows/BasePlate.json";
import fastPlate from "../../../../workflows/FastPlate.json";
import img2imgPlate from "../../../../workflows/Img2Img.json";
import upscalePlate from "../../../../workflows/Upscale.json";
import type { StylePresetId } from "../../image-options";
import { ProviderError, type ImageInput, type ImageWorkflowId } from "./contracts";

interface ModelSet {
  checkpoint: string;
  loraName: string | null;
  loraStrengthModel: number;
  loraStrengthClip: number;
  upscaleModel: string;
}

function getModelSet(stylePreset: StylePresetId): ModelSet {
  const defaultCkpt = process.env.COMFYUI_CHECKPOINT_DEFAULT?.trim() || "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors";
  const animeCkpt = process.env.COMFYUI_CHECKPOINT_ANIME?.trim() || "ponyDiffusionV6XL_v6StartWithThisOne-003.safetensors";
  const upscaler = process.env.COMFYUI_UPSCALER?.trim() || "4xUltrasharp_4xUltrasharpV10.pt";

  const models: Record<StylePresetId, ModelSet> = {
    default: {
      checkpoint: defaultCkpt,
      loraName: "LoRA-NaturePhotoreal-landscapes-SDXL-v1.safetensors",
      loraStrengthModel: 1,
      loraStrengthClip: 1,
      upscaleModel: upscaler,
    },
    realistic: {
      checkpoint: defaultCkpt,
      loraName: "LoRA-NaturePhotoreal-landscapes-SDXL.safetensors",
      loraStrengthModel: 0.8,
      loraStrengthClip: 0.8,
      upscaleModel: upscaler,
    },
    anime: {
      checkpoint: animeCkpt,
      loraName: "add-detail-xl.safetensors",
      loraStrengthModel: 0.75,
      loraStrengthClip: 0.45,
      upscaleModel: upscaler,
    },
    general: {
      checkpoint: defaultCkpt,
      loraName: null,
      loraStrengthModel: 0,
      loraStrengthClip: 0,
      upscaleModel: upscaler,
    },
  };

  return models[stylePreset];
}

type Node = { class_type: string; inputs: Record<string, unknown> };
type Workflow = Record<string, Node>;

const requiredBaseNodes = {
  "1": "CheckpointLoaderSimple",
  "4": "KSampler",
  "6": "VAEDecode",
  "7": "SaveImage",
  "46": "KSampler",
  "95": "CLIPTextEncode",
  "96": "CLIPTextEncode",
  "104": "ImageUpscaleWithModel",
  "107": "UpscaleModelLoader",
  "108": "EmptyLatentImage",
  "111": "LoraLoader",
};

const requiredFastNodes = {
  "1": "CheckpointLoaderSimple",
  "4": "KSampler",
  "6": "VAEDecode",
  "7": "SaveImage",
  "95": "CLIPTextEncode",
  "96": "CLIPTextEncode",
  "108": "EmptyLatentImage",
};

const requiredImg2ImgNodes = {
  "1": "CheckpointLoaderSimple",
  "2": "LoadImage",
  "3": "VAEEncode",
  "4": "KSampler",
  "6": "VAEDecode",
  "7": "SaveImage",
  "95": "CLIPTextEncode",
  "96": "CLIPTextEncode",
};

const requiredUpscaleNodes = {
  "2": "LoadImage",
  "7": "SaveImage",
  "104": "ImageUpscaleWithModel",
  "107": "UpscaleModelLoader",
};

export const SAVE_NODE = "7";

function validateNodes(workflow: Workflow, required: Record<string, string>, label: string) {
  for (const [id, type] of Object.entries(required)) {
    if (workflow[id]?.class_type !== type || !workflow[id].inputs) {
      throw new ProviderError("provider_config", `El workflow ${label} no es compatible`);
    }
  }
}

export function resolveWorkflowId(input: ImageInput): ImageWorkflowId {
  if (input.operation === "img2img") return "img2img";
  if (input.operation === "upscale") return "upscale";
  if (input.workflow === "fast") return "fast";
  return "baseplate";
}

export function buildWorkflow(input: ImageInput, seed: number) {
  const workflowId = resolveWorkflowId(input);
  const model = getModelSet(input.stylePreset);

  if (workflowId === "upscale") {
    const workflow: Workflow = structuredClone(upscalePlate);
    validateNodes(workflow, requiredUpscaleNodes, "Upscale");
    if (!input.sourceImageName) {
      throw new ProviderError("provider_config", "El escalado requiere una imagen de origen");
    }
    workflow["2"].inputs.image = input.sourceImageName;
    workflow["107"].inputs.model_name = model.upscaleModel;
    workflow[SAVE_NODE].inputs.filename_prefix = "Lumora-Upscale";
    return workflow;
  }

  if (workflowId === "img2img") {
    const workflow: Workflow = structuredClone(img2imgPlate);
    validateNodes(workflow, requiredImg2ImgNodes, "Img2Img");
    if (!input.sourceImageName) {
      throw new ProviderError("provider_config", "Imagen a imagen requiere una imagen de origen");
    }
    workflow["1"].inputs.ckpt_name = model.checkpoint;
    workflow["2"].inputs.image = input.sourceImageName;
    workflow["95"].inputs.text = input.positivePrompt;
    workflow["96"].inputs.text = input.negativePrompt;
    const base = workflow["4"].inputs;
    base.seed = seed;
    base.denoise = typeof input.denoise === "number" ? Math.min(0.95, Math.max(0.1, input.denoise)) : 0.6;
    if (input.steps !== undefined) base.steps = input.steps;
    if (input.cfg !== undefined) base.cfg = input.cfg;
    if (input.samplerName !== undefined) base.sampler_name = input.samplerName;
    if (input.scheduler !== undefined) base.scheduler = input.scheduler;
    workflow[SAVE_NODE].inputs.filename_prefix = "Lumora-Img2Img";
    return workflow;
  }

  if (workflowId === "fast") {
    const workflow: Workflow = structuredClone(fastPlate);
    validateNodes(workflow, requiredFastNodes, "FastPlate");
    workflow["1"].inputs.ckpt_name = model.checkpoint;
    workflow["95"].inputs.text = input.positivePrompt;
    workflow["96"].inputs.text = input.negativePrompt;
    Object.assign(workflow["108"].inputs, { width: input.width, height: input.height });
    const base = workflow["4"].inputs;
    base.seed = seed;
    if (input.steps !== undefined) base.steps = input.steps;
    if (input.cfg !== undefined) base.cfg = input.cfg;
    if (input.samplerName !== undefined) base.sampler_name = input.samplerName;
    if (input.scheduler !== undefined) base.scheduler = input.scheduler;
    workflow[SAVE_NODE].inputs.filename_prefix = "Lumora-Fast";
    return workflow;
  }

  const workflow: Workflow = structuredClone(basePlate);
  validateNodes(workflow, requiredBaseNodes, "BasePlate");
  workflow["1"].inputs.ckpt_name = model.checkpoint;
  workflow["107"].inputs.model_name = model.upscaleModel;
  if (model.loraName) {
    Object.assign(workflow["111"].inputs, {
      lora_name: model.loraName,
      strength_model: model.loraStrengthModel,
      strength_clip: model.loraStrengthClip,
    });
  } else {
    workflow["4"].inputs.model = ["1", 0];
    workflow["95"].inputs.clip = ["1", 1];
    workflow["96"].inputs.clip = ["1", 1];
    delete workflow["111"];
  }

  workflow["95"].inputs.text = input.positivePrompt;
  workflow["96"].inputs.text = input.negativePrompt;
  Object.assign(workflow["108"].inputs, { width: input.width, height: input.height });
  const base = workflow["4"].inputs;
  base.seed = seed;
  if (input.steps !== undefined) base.steps = input.steps;
  if (input.cfg !== undefined) base.cfg = input.cfg;
  if (input.samplerName !== undefined) base.sampler_name = input.samplerName;
  if (input.scheduler !== undefined) base.scheduler = input.scheduler;
  workflow["46"].inputs.seed = Math.floor(Math.random() * 9_999_999_999);
  workflow[SAVE_NODE].inputs.filename_prefix = "Lumora";
  return workflow;
}
