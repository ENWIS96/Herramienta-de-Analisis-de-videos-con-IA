import {
  deleteStoredAnalysis,
  getAnalysisView,
} from "@/lib/analysis-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function notFoundResponse(): Response {
  return Response.json(
    { error: "El análisis solicitado no existe." },
    { status: 404 }
  );
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id } = await context.params;
    const analysis = await getAnalysisView(id);
    return Response.json(analysis);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return notFoundResponse();
    }
    const message =
      error instanceof Error ? error.message : "No se pudo abrir el análisis.";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id } = await context.params;
    await getAnalysisView(id);
    await deleteStoredAnalysis(id);
    return Response.json({ deleted: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return notFoundResponse();
    }
    const message =
      error instanceof Error ? error.message : "No se pudo eliminar el análisis.";
    return Response.json({ error: message }, { status: 400 });
  }
}
