import {
  createOllamaChatProvider,
  createProviderFromModel,
} from '@future-agi/omega-core';
import type { JsonObject, ModelProvider } from '@future-agi/omega-core';
import { z } from 'zod';

export type LiveModel =
  | { kind: 'openai'; model: string; apiKey: string }
  | { kind: 'ollama'; model: string; name: string; baseUrl: string };

export const localTimeouts = {
  request: 90_000,
  step: 100_000,
  workflow: 560_000,
};

export function liveModelConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): LiveModel {
  const model = env['OMEGA_MODEL']?.trim() || 'openai:gpt-4o-mini';
  if (/^openai:[A-Za-z0-9_.-]+$/.test(model)) {
    const apiKey = env['OPENAI_API_KEY']?.trim();
    if (!apiKey)
      throw new Error(
        'Configure OPENAI_API_KEY for OpenAI, or select ollama:qwen2.5:7b.',
      );
    return { kind: 'openai', model, apiKey };
  }
  if (!/^ollama:[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)?$/.test(model))
    throw new Error(
      'OMEGA_MODEL must use openai:<model> or ollama:<model>[:tag].',
    );
  const configured = env['OLLAMA_HOST']?.trim() || 'http://127.0.0.1:11434';
  const address = URL.parse(
    configured.includes('://') ? configured : `http://${configured}`,
  );
  if (
    !address ||
    address.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(address.hostname) ||
    address.username ||
    address.password ||
    address.pathname !== '/' ||
    address.search ||
    address.hash
  )
    throw new Error('OLLAMA_HOST must be a loopback HTTP server root.');
  address.port ||= '11434';
  const name = model.slice('ollama:'.length);
  return {
    kind: 'ollama',
    model,
    name: name.includes(':') ? name : `${name}:latest`,
    baseUrl: address.origin,
  };
}

export async function assertLiveModelReady(
  configuration = liveModelConfiguration(),
  request: typeof fetch = fetch,
): Promise<LiveModel> {
  if (configuration.kind === 'openai') return configuration;
  const { baseUrl, name } = configuration;
  let models;
  try {
    const response = await request(`${baseUrl}/api/tags`, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Model list unavailable');
    models = z
      .object({ models: z.array(z.object({ name: z.string() })) })
      .parse(await response.json()).models;
  } catch {
    throw new Error(
      `Start Ollama at ${baseUrl} before running live NightWatch.`,
    );
  }
  if (!models.some((entry) => entry.name === name))
    throw new Error(
      `Ollama model ${name} is missing. Run: ollama pull ${name}`,
    );
  return configuration;
}

export function createLiveModel(
  config: LiveModel,
  schemaFor: (agent: string) => JsonObject,
  request: typeof fetch = fetch,
): ModelProvider {
  if (config.kind === 'openai') {
    return createProviderFromModel(config.model, {
      apiKey: config.apiKey,
      providerDefaults: false,
      retry: false,
      timeoutMs: 10_000,
      totalTimeoutMs: 15_000,
    });
  }
  const provider = createOllamaChatProvider({
    id: config.model,
    model: config.name,
    baseUrl: config.baseUrl,
    options: { temperature: 0 },
    numCtx: 4096,
    keepAlive: '15m',
    nativeStructuredOutput: true,
    timeoutMs: localTimeouts.request,
    totalTimeoutMs: localTimeouts.request,
    fetch: (url, options) => request(url, { ...options, redirect: 'error' }),
  });
  return {
    id: provider.id,
    supports: provider.supports,
    generate(input) {
      return provider.generate({
        ...input,
        responseFormat: {
          type: 'json_schema',
          name: 'nightwatch_decision',
          schema: schemaFor(input.agent.id),
        },
      });
    },
  };
}
