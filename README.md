# Analizador de demos Creatio

Aplicación Next.js (App Router) que analiza grabaciones `.mp4` de Teams (hasta 20 minutos) con la API gratuita de Gemini y genera un desglose interactivo: resumen, capítulos con capturas y puntos clave.

## Requisitos

- Node.js 20+
- Una API key de [Google AI Studio](https://aistudio.google.com/apikey)

## Instalación

```bash
npm install
cp .env.local.example .env.local
```

Edita `.env.local` y coloca tu clave:

```
GEMINI_API_KEY=tu_api_key
```

## Desarrollo

```bash
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000), arrastra un `.mp4` e inicia el análisis. Durante el análisis actual el video se reproduce con `URL.createObjectURL`; al abrirlo desde el historial se sirve desde el almacenamiento local con soporte de rangos para conservar el seek por timestamp.

El análisis de videos largos puede tardar varios minutos (subida, procesamiento `PROCESSING → ACTIVE` y generación JSON).

## Elegir el modelo

El desplegable de la interfaz se llena con los modelos reales que admite tu API key (`GET /api/models`, filtrando los de imagen, audio y embeddings). La opción **Automático** usa la cadena por defecto.

Durante el análisis, el panel de progreso muestra cada intento con su modelo, el número de intento y el motivo del fallo si lo hay, y al final se marca con qué modelo se generó el resultado. El endpoint responde en NDJSON en streaming, así que los eventos aparecen en vivo.

## Modelos y errores 503

Los modelos gratuitos se saturan en horas punta y responden `503 UNAVAILABLE`. El endpoint reintenta con espera creciente y, si un modelo sigue caído o responde `404`, pasa al siguiente de la lista (`gemini-3.6-flash`, `gemini-3.5-flash`, `gemini-3.7-flash`). El video ya subido se reutiliza, así que los reintentos no repiten la subida.

Para fijar un modelo concreto, define `GEMINI_MODEL` en `.env.local`.

## Historial persistente

Cada análisis exitoso se guarda automáticamente en:

```text
data/analyses/<id>/
├── analysis.json
├── video.mp4
└── captures/
    ├── 0.jpg
    └── ...
```

Esta carpeta está excluida de Git porque contiene videos y datos privados. El historial persiste al cerrar el navegador y reiniciar Next.js. Para respaldarlo o moverlo a otro computador, copia la carpeta `data/analyses` junto con el proyecto.

Opcionalmente puedes cambiar la ubicación con `ANALYSIS_DATA_DIR` en `.env.local`. El proceso que ejecuta Next.js necesita permisos de lectura y escritura sobre esa carpeta.

Desde “Análisis guardados” puedes abrir un resultado sin volver a llamar a Gemini, reproducir el video, navegar por capítulos, descargar el informe Word o eliminar permanentemente todo el registro.

## Informe Word

El botón **Descargar Word** genera un `.docx` bajo demanda desde los datos guardados, sin dejar copias adicionales en disco. Estructura del documento:

- Portada con título, archivo y tabla de metadatos (fecha, modelo, capítulos, capturas, tamaño).
- Resumen ejecutivo destacado con barra de color.
- Índice de contenido con la marca de tiempo de cada momento.
- Un apartado por capítulo con badge de timestamp, captura a página completa y pie de figura numerado.
- Puntos clave numerados y cierre.
- Encabezado y pie con numeración "Página X de Y".

Las capturas se insertan conservando su proporción real (leída del propio JPEG) y con interlineado explícito, que es lo que evita que Word las recorte a una franja.
