import { isSelectableModel, modelLabel, DEFAULT_MODEL_CHAIN } from "@/lib/models";
import type { ModelOption } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ApiModel = {
  name?: string;
  supportedGenerationMethods?: string[];
};

export async function GET(): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Falta GEMINI_API_KEY en el entorno del servidor." },
      { status: 500 }
    );
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${apiKey}`,
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error(`Google respondió ${response.status} al listar modelos.`);
    }

    const payload = (await response.json()) as { models?: ApiModel[] };
    const discovered: ModelOption[] = (payload.models ?? [])
      .map((model) => ({
        id: (model.name ?? "").replace(/^models\//, ""),
        methods: model.supportedGenerationMethods,
      }))
      .filter(({ id, methods }) => isSelectableModel(id, methods))
      .map(({ id }) => ({ id, label: modelLabel(id) }));
    const models = Array.from(
      new Map(discovered.map((model) => [model.id, model])).values()
    );

    const recommended = DEFAULT_MODEL_CHAIN.filter((id) =>
      models.some((model) => model.id === id)
    );

    models.sort((a, b) => {
      const rankA = recommended.indexOf(a.id);
      const rankB = recommended.indexOf(b.id);
      if (rankA !== -1 || rankB !== -1) {
        return (rankA === -1 ? 99 : rankA) - (rankB === -1 ? 99 : rankB);
      }
      return a.id.localeCompare(b.id);
    });

    return Response.json({ models, defaultChain: recommended });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "No se pudieron listar los modelos.";
    return Response.json({ error: message }, { status: 502 });
  }
}
