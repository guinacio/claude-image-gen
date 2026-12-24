import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  getApiKeyEnvVarForProvider,
  getDefaultModelForProvider,
  resolveProviderForModel,
  retiredOpenAIModelError,
} from "../build/provider.js";
import { createRuntimeConfig, parseImageProvider } from "../build/runtime.js";

test("resolveProviderForModel routes OpenAI model families to openai", () => {
  assert.equal(resolveProviderForModel("gpt-image-2"), "openai");
  assert.equal(resolveProviderForModel("gpt-image-1-mini"), "openai");
  assert.equal(resolveProviderForModel("gpt-image-2.6-sunburst"), "openai");
  assert.equal(resolveProviderForModel("  GPT-Image-2  "), "openai");
});

test("retiredOpenAIModelError names the DALL-E shutdown and leaves gpt-image alone", () => {
  assert.match(retiredOpenAIModelError("dall-e-3"), /2026-05-12/);
  assert.match(retiredOpenAIModelError("  DALL-E-2  "), /dall-e-2/i);
  assert.match(retiredOpenAIModelError("dall-e-3"), /such as gpt-image-2\.6-sunburst\./);
  assert.equal(retiredOpenAIModelError("gpt-image-2"), undefined);
  assert.equal(resolveProviderForModel("dall-e-3"), "gemini");
});

test("resolveProviderForModel defaults everything else to gemini", () => {
  assert.equal(resolveProviderForModel("gemini-3-pro-image"), "gemini");
  assert.equal(resolveProviderForModel("gemini-3.1-flash-lite-image"), "gemini");
  assert.equal(resolveProviderForModel(" Gemini-3-Pro-Image "), "gemini");
  assert.equal(resolveProviderForModel("some-unknown-model"), "gemini");
});

test("getApiKeyEnvVarForProvider names the provider env var", () => {
  assert.equal(getApiKeyEnvVarForProvider("openai"), "OPENAI_API_KEY");
  assert.equal(getApiKeyEnvVarForProvider("gemini"), "GEMINI_API_KEY");
});

test("getDefaultModelForProvider picks the provider-specific default", () => {
  const config = createRuntimeConfig({
    GEMINI_API_KEY: "gemini-key",
    GEMINI_DEFAULT_MODEL: "gemini-custom-image",
    OPENAI_DEFAULT_MODEL: "gpt-image-custom",
  });

  assert.equal(getDefaultModelForProvider(config, "gemini"), "gemini-custom-image");
  assert.equal(getDefaultModelForProvider(config, "openai"), "gpt-image-custom");
});

test("parseImageProvider honours explicit values case-insensitively", () => {
  assert.equal(parseImageProvider("openai", "gemini-key", ""), "openai");
  assert.equal(parseImageProvider("  OpenAI  ", "", ""), "openai");
  assert.equal(parseImageProvider("GEMINI", "", "openai-key"), "gemini");
});

test("parseImageProvider infers the provider from available keys when unset", () => {
  assert.equal(parseImageProvider(undefined, "gemini-key", ""), "gemini");
  assert.equal(parseImageProvider(undefined, "", "openai-key"), "openai");
  assert.equal(parseImageProvider(undefined, "gemini-key", "openai-key"), "gemini");
  assert.equal(parseImageProvider(undefined, "", ""), "gemini");
  assert.equal(parseImageProvider("nonsense", "", "openai-key"), "openai");
});

test("createRuntimeConfig reads OpenAI environment variables", () => {
  const config = createRuntimeConfig({
    OPENAI_API_KEY: "  openai-key  ",
    OPENAI_DEFAULT_MODEL: "  gpt-image-2  ",
    IMAGE_PROVIDER: "openai",
  });

  assert.equal(config.openaiApiKey, "openai-key");
  assert.equal(config.openaiDefaultModel, "gpt-image-2");
  assert.equal(config.geminiApiKey, "");
  assert.equal(config.defaultProvider, "openai");
});

test("createRuntimeConfig falls back to built-in defaults", () => {
  const config = createRuntimeConfig({ GEMINI_API_KEY: "gemini-key" });

  assert.equal(config.openaiApiKey, "");
  // gpt-image-2 shuts down on 2027-02-10, so it must not be the built-in default.
  assert.equal(config.openaiDefaultModel, "gpt-image-2.6-sunburst");
  assert.equal(config.geminiDefaultModel, "gemini-3-pro-image");
  assert.equal(config.defaultProvider, "gemini");
});

test("createRuntimeConfig reads REQUEST_TIMEOUT_MS before the older Gemini-named variable", () => {
  const cases = [
    [{ REQUEST_TIMEOUT_MS: "300000" }, 300000],
    [{ GEMINI_REQUEST_TIMEOUT_MS: "120000" }, 120000],
    [{ REQUEST_TIMEOUT_MS: "300000", GEMINI_REQUEST_TIMEOUT_MS: "120000" }, 300000],
    [{ REQUEST_TIMEOUT_MS: "  ", GEMINI_REQUEST_TIMEOUT_MS: "120000" }, 120000],
    // gpt-image-2.6-sunburst took 60.2 s on a detailed scene (2026-12-24), so the
    // old 60 s default aborted normal requests on the default model.
    [{}, 180000],
  ];

  for (const [env, expected] of cases) {
    const config = createRuntimeConfig({ GEMINI_API_KEY: "gemini-key", ...env });
    assert.equal(config.requestTimeoutMs, expected, JSON.stringify(env));
  }
});

test("the Claude Desktop extension ships the same request timeout as the server", () => {
  const manifest = JSON.parse(
    fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8")
  );
  const setting = manifest.user_config.GEMINI_REQUEST_TIMEOUT_MS;

  assert.equal(setting.default, createRuntimeConfig({}).requestTimeoutMs);
  assert.ok(setting.default <= setting.max);
});
