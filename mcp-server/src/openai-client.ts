import { basename } from "node:path";
import OpenAI, { toFile } from "openai";
import {
  ALPHA_CAPABLE_OUTPUT_FORMATS,
  MODEL_DISCOVERY_TIMEOUT_MS,
} from "./types.js";
import type {
  AspectRatio,
  GenerateImageInput,
  GenerateImageResult,
  ImageBackground,
  ImageOutputFormat,
  ImageProviderClient,
  SvgReasoningEffort,
} from "./types.js";

const OPENAI_IMAGE_MODEL_PATTERN = /^gpt-image/;

export type OpenAIImageSize = "1024x1024" | "1536x1024" | "1024x1536";

interface AspectRatioMapping {
  size: OpenAIImageSize;
  /** The aspect ratio that the delivered size actually represents. */
  deliveredRatio: AspectRatio;
}

const ASPECT_RATIO_SIZES: Record<AspectRatio, AspectRatioMapping> = {
  "1:1": { size: "1024x1024", deliveredRatio: "1:1" },
  "3:2": { size: "1536x1024", deliveredRatio: "3:2" },
  "4:3": { size: "1536x1024", deliveredRatio: "3:2" },
  "16:9": { size: "1536x1024", deliveredRatio: "3:2" },
  "2:3": { size: "1024x1536", deliveredRatio: "2:3" },
  "3:4": { size: "1024x1536", deliveredRatio: "2:3" },
  "9:16": { size: "1024x1536", deliveredRatio: "2:3" },
};

export interface OpenAIConfig {
  apiKey: string;
  requestTimeoutMs: number;
}

/**
 * Maps a requested aspect ratio onto the closest size supported by OpenAI image
 * models. When the mapping is inexact a warning describing the substitution is
 * returned alongside the size.
 */
export function mapAspectRatioToOpenAISize(
  aspectRatio: AspectRatio | undefined
): { size: OpenAIImageSize; warning?: string } {
  if (!aspectRatio) {
    return { size: "1024x1024" };
  }

  const mapping = ASPECT_RATIO_SIZES[aspectRatio];
  if (!mapping) {
    return { size: "1024x1024" };
  }

  if (mapping.deliveredRatio === aspectRatio) {
    return { size: mapping.size };
  }

  return {
    size: mapping.size,
    warning: `Aspect ratio ${aspectRatio} is not supported by OpenAI image models; generated at ${mapping.deliveredRatio} (${mapping.size}) instead.`,
  };
}

export interface ResolvedOutputOptions {
  background?: ImageBackground;
  outputFormat?: ImageOutputFormat;
  error?: string;
}

/**
 * Reconciles the requested background with the requested output format.
 *
 * A transparent background needs an alpha channel, which JPEG cannot carry. An
 * explicit JPEG request is a contradiction and is rejected rather than silently
 * flattened; when no format was requested at all, PNG is selected so that
 * asking for transparency is enough to actually get it.
 */
export function resolveOutputOptions(
  background: ImageBackground | undefined,
  outputFormat: ImageOutputFormat | undefined
): ResolvedOutputOptions {
  if (background !== "transparent") {
    return { background, outputFormat };
  }

  if (outputFormat && !ALPHA_CAPABLE_OUTPUT_FORMATS.includes(outputFormat)) {
    return {
      error: `A transparent background requires an output format with an alpha channel (${ALPHA_CAPABLE_OUTPUT_FORMATS.join(" or ")}); "${outputFormat}" cannot carry one.`,
    };
  }

  return { background, outputFormat: outputFormat ?? "png" };
}

/**
 * Rejects option combinations that the OpenAI Image API documents as invalid,
 * so they fail locally with a clear reason instead of as an API error:
 * - frameCount and frameDurationMs only exist for GIF output;
 * - SVG output is generation-only (the edit endpoint has no SVG format), and
 *   referenceImages always go to the edit endpoint;
 * - GIF output does not support masks;
 * - svgModel and svgReasoningEffort only exist for SVG output, and the API's
 *   svg object requires a model, so an effort alone has nowhere to go.
 * Returns undefined when the combination is valid.
 */
export function checkFormatSpecificOptions(input: {
  outputFormat?: ImageOutputFormat;
  frameCount?: number;
  frameDurationMs?: number;
  svgModel?: string;
  svgReasoningEffort?: SvgReasoningEffort;
  hasReferenceImages: boolean;
  hasMask: boolean;
}): string | undefined {
  const frameOptions = [
    input.frameCount !== undefined ? "frameCount" : undefined,
    input.frameDurationMs !== undefined ? "frameDurationMs" : undefined,
  ].filter((option): option is string => option !== undefined);

  if (frameOptions.length > 0 && input.outputFormat !== "gif") {
    return `${frameOptions.join(" and ")} only apply to animated GIF output; set outputFormat to "gif".`;
  }

  const svgOptions = [
    input.svgModel ? "svgModel" : undefined,
    input.svgReasoningEffort ? "svgReasoningEffort" : undefined,
  ].filter((option): option is string => option !== undefined);

  if (svgOptions.length > 0 && input.outputFormat !== "svg") {
    return `${svgOptions.join(" and ")} only apply to SVG output; set outputFormat to "svg".`;
  }

  if (input.svgReasoningEffort && !input.svgModel) {
    return "svgReasoningEffort sets the effort of the model that authors the SVG, so it needs svgModel too.";
  }

  if (input.outputFormat === "svg" && input.hasReferenceImages) {
    return 'SVG output is only available when generating from a prompt; OpenAI does not support it for edits, which is how referenceImages are sent.';
  }

  if (input.outputFormat === "gif" && input.hasMask) {
    return "GIF output does not support masks.";
  }

  return undefined;
}

export interface ObservedRejection {
  /** Model ids this rejection was actually observed on. */
  models: RegExp;
  /** The option, written the way a caller passes it. */
  option: string;
  /** What the API answered, verbatim, when this was observed. */
  apiMessage: string;
}

/**
 * Options that a given model is known to reject, recorded from real API
 * responses.
 *
 * This is deliberately a list of *observed failures*, not a capability matrix.
 * Declaring what each model supports would mean maintaining a table that goes
 * stale the moment a model ships, and silently disabling options on models that
 * do support them. Recording only what was seen to fail keeps unknown
 * combinations flowing through to the API, which is the authority on them --
 * and when the API refuses, describeOpenAIFailure passes its reason back.
 *
 * Verified as of 2026-08:
 *   gpt-image-2  background: "transparent"  -> 400, entry below
 *   gpt-image-2  no background/outputFormat -> works, on both generate and edit
 * Verified on 2026-12-24, generate endpoint, PNG with a real alpha channel:
 *   gpt-image-2.6-sunburst  background: "transparent"  -> works
 *   gpt-image-2.6-flare     background: "transparent"  -> works
 * Not verified on any model: mask, webp and jpeg output, and background
 * auto/opaque.
 * dall-e models shut down on 2026-05-12 and are rejected before routing.
 */
const OBSERVED_MODEL_REJECTIONS: readonly ObservedRejection[] = [
  {
    // gpt-image-2 and its dated snapshots only. A bare prefix would also catch
    // the gpt-image-2.5 family, where this refusal was never observed.
    models: /^gpt-image-2(-\d{4}-\d{2}-\d{2})?$/,
    option: 'background: "transparent"',
    apiMessage: "Transparent background is not supported for this model.",
  },
];

/**
 * Returns the recorded rejection for a model/option pair, when there is one.
 * A miss means "not known to fail", never "known to work".
 */
export function findObservedRejection(
  model: string | undefined,
  options: { background?: ImageBackground }
): ObservedRejection | undefined {
  if (!model || options.background !== "transparent") {
    return undefined;
  }

  return OBSERVED_MODEL_REJECTIONS.find(
    (rejection) =>
      rejection.option === 'background: "transparent"' &&
      rejection.models.test(model)
  );
}

/**
 * Turns a thrown request failure into a caller-facing message.
 *
 * Client-side (4xx) failures describe what was wrong with the caller's own
 * request -- which option a model refused, and why -- so that text is passed
 * through. Server-side and transport failures stay generic, because their
 * wording describes infrastructure rather than anything the caller can act on.
 */
export function describeOpenAIFailure(error: unknown): {
  error: string;
  internalError: string;
} {
  const internalError = error instanceof Error ? error.message : String(error);

  const status =
    error instanceof OpenAI.APIError ? error.status : undefined;

  if (typeof status === "number" && status >= 400 && status < 500) {
    return {
      error: `OpenAI rejected the request: ${internalError}`,
      internalError,
    };
  }

  return { error: "OpenAI image generation failed.", internalError };
}

/**
 * Fetches the image-capable model ids exposed by the OpenAI API.
 * Throws on failure so callers can decide how to fall back.
 */
export async function fetchOpenAIImageModels(
  apiKey: string,
  timeoutMs: number = MODEL_DISCOVERY_TIMEOUT_MS
): Promise<string[]> {
  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const page = await client.models.list({
      timeout: timeoutMs,
      signal: controller.signal,
    });
    const imageModels = new Set<string>();

    for await (const model of page) {
      if (model.id && OPENAI_IMAGE_MODEL_PATTERN.test(model.id)) {
        imageModels.add(model.id);
      }
    }

    return [...imageModels].sort((left, right) => left.localeCompare(right));
  } finally {
    clearTimeout(timeoutId);
  }
}

function mimeTypeForOutputFormat(outputFormat?: string): string {
  switch (outputFormat) {
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "svg":
      return "image/svg+xml";
    default:
      return "image/png";
  }
}

export class OpenAIImageClient implements ImageProviderClient {
  private readonly client: OpenAI;
  private readonly config: OpenAIConfig;

  constructor(config: OpenAIConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      timeout: config.requestTimeoutMs,
    });
    this.config = config;
  }

  async generateImage(input: GenerateImageInput): Promise<GenerateImageResult> {
    const timeoutMs = input.timeoutMs || this.config.requestTimeoutMs;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const modelName = input.model;
      // An explicit size wins over the aspect ratio mapping, which only knows
      // the three standard sizes. Its limits are model-specific, so the API
      // checks them.
      const mapped = mapAspectRatioToOpenAISize(input.aspectRatio);
      const size = input.size ?? mapped.size;
      const warning = input.size ? undefined : mapped.warning;
      const warnings = warning ? [warning] : undefined;
      const requestOptions = {
        timeout: timeoutMs,
        signal: controller.signal,
      };

      const hasReferenceImages = Boolean(
        input.referenceImages && input.referenceImages.length > 0
      );

      // A mask marks which region of the base image to repaint, so it only has
      // meaning when there is a base image to edit.
      if (input.mask && !hasReferenceImages) {
        return {
          success: false,
          errorCode: "MASK_WITHOUT_REFERENCE_IMAGE",
          error:
            "A mask can only be used together with referenceImages, since it marks the region of the base image to repaint.",
          warnings,
        };
      }

      const outputOptions = resolveOutputOptions(
        input.background,
        input.outputFormat
      );

      if (outputOptions.error) {
        return {
          success: false,
          errorCode: "INCOMPATIBLE_OUTPUT_OPTIONS",
          error: outputOptions.error,
          warnings,
        };
      }

      const formatError = checkFormatSpecificOptions({
        outputFormat: outputOptions.outputFormat,
        frameCount: input.frameCount,
        frameDurationMs: input.frameDurationMs,
        svgModel: input.svgModel,
        svgReasoningEffort: input.svgReasoningEffort,
        hasReferenceImages,
        hasMask: Boolean(input.mask),
      });

      if (formatError) {
        return {
          success: false,
          errorCode: "INCOMPATIBLE_OUTPUT_OPTIONS",
          error: formatError,
          warnings,
        };
      }

      const rejection = findObservedRejection(modelName, {
        background: outputOptions.background,
      });

      if (rejection) {
        return {
          success: false,
          errorCode: "OPTION_UNSUPPORTED_BY_MODEL",
          error: `${rejection.option} is not supported by ${modelName}. The API answers: "${rejection.apiMessage}". Whether other models accept this option has not been verified.`,
          warnings,
        };
      }

      // gpt-image models always return base64 payloads, so response_format is
      // never sent. input_fidelity is left to the model default as well.
      // output_format is added per endpoint below, since only generation
      // accepts svg.
      const sharedOptions = {
        model: modelName,
        prompt: input.prompt,
        size,
        ...(outputOptions.background
          ? { background: outputOptions.background }
          : {}),
        ...(input.complexity ? { complexity: input.complexity } : {}),
        ...(input.frameCount !== undefined
          ? { frame_count: input.frameCount }
          : {}),
        ...(input.frameDurationMs !== undefined
          ? { frame_duration_ms: input.frameDurationMs }
          : {}),
      };
      const outputFormat = outputOptions.outputFormat;

      let response;
      if (hasReferenceImages) {
        const image = await Promise.all(
          input.referenceImages!.map((ref) =>
            toFile(Buffer.from(ref.base64Data, "base64"), basename(ref.filePath), {
              type: ref.mimeType,
            })
          )
        );

        const mask = input.mask
          ? await toFile(
              Buffer.from(input.mask.base64Data, "base64"),
              basename(input.mask.filePath),
              { type: input.mask.mimeType }
            )
          : undefined;

        // checkFormatSpecificOptions already refused svg alongside
        // referenceImages, so the edit endpoint never sees it.
        const editFormat =
          outputFormat === "svg" ? undefined : outputFormat;

        response = await this.client.images.edit(
          {
            ...sharedOptions,
            image,
            ...(mask ? { mask } : {}),
            ...(editFormat ? { output_format: editFormat } : {}),
          },
          requestOptions
        );
      } else {
        // The svg object is only sent when a model is named: accounts without
        // SVG model selection must omit it, and the plain svg format still works.
        const svg = input.svgModel
          ? {
              model: input.svgModel,
              ...(input.svgReasoningEffort
                ? { reasoning: { effort: input.svgReasoningEffort } }
                : {}),
            }
          : undefined;

        response = await this.client.images.generate(
          {
            ...sharedOptions,
            ...(outputFormat ? { output_format: outputFormat } : {}),
            ...(svg ? { svg } : {}),
          },
          requestOptions
        );
      }

      const base64Data = response.data?.[0]?.b64_json;
      if (!base64Data) {
        return {
          success: false,
          errorCode: "OPENAI_EMPTY_RESPONSE",
          error: "OpenAI did not return a generated image.",
          warnings,
        };
      }

      return {
        success: true,
        base64Data,
        mimeType: mimeTypeForOutputFormat(
          response.output_format ?? outputFormat
        ),
        warnings,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        return {
          success: false,
          errorCode: "REQUEST_TIMEOUT",
          error: `Image generation timed out after ${timeoutMs}ms.`,
          internalError: error instanceof Error ? error.message : String(error),
        };
      }

      const described = describeOpenAIFailure(error);
      return {
        success: false,
        errorCode: "OPENAI_API_ERROR",
        error: described.error,
        internalError: described.internalError,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
