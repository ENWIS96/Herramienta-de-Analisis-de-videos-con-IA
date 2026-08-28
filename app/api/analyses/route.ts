import { listStoredAnalyses } from "@/lib/analysis-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const analyses = await listStoredAnalyses();
    return Response.json({ analyses });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "No se pudo cargar el historial.";
    return Response.json({ error: message }, { status: 500 });
  }
}
