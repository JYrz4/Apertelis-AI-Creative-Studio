# Manual de uso de Apertelis (ES)

Apertelis es un estudio web local de inteligencia artificial construido con Next.js 16 y SQLite (`node:sqlite`). Permite conversar con modelos de texto, preparar prompts estructurados y gestionar una cola persistente de generación de imágenes con biblioteca integrada. Se desarrolló anteriormente con el nombre Lumora; los identificadores técnicos LUMORA_ y .lumora se conservan para que las instalaciones y copias existentes sigan siendo compatibles.

## 1. Demo offline (sin GPU ni claves)

La configuración por defecto funciona completamente sin conexión a servicios externos ni claves API.

Requisitos: **Node.js 24.24.0 LTS** y **npm 11.21.3** (incluido en esa versión de Node), o una versión posterior compatible y parcheada de las mismas ramas 24.x/11.x. Next.js está fijado a 16.5.3 tras la [actualización de seguridad de diciembre de 2026](https://nextjs.org/blog/december-2026-security-release).

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run db:migrate
npm run dev
```

Abre `http://127.0.0.1:3000`. Para ejecutar la versión compilada:

```sh
npm run build
npm start
```

> **Importante:** En modo simulación (`LUMORA_AI_MODE=mock`), las respuestas de chat y las imágenes PNG son salidas sintéticas etiquetadas explícitamente como **Simulación offline**. No se presentan como inferencia real.

## 2. Vistas principales

- **Inicio:** Resumen de conversaciones recientes, biblioteca de imágenes, saldo de créditos y modo activo de chat/imagen.
- **Chat:**
  - Streaming en tiempo real (SSE) y botón de cancelación real.
  - Búsqueda por título o contenido, fijado (pin), archivo, carpetas y paginación.
  - Edición de mensajes propios, guardado y regeneración, y regeneración de respuestas.
  - Selector de modo (`General`, `Crear prompt`, `Mejorar prompt`, `Explicar prompt`, `Generar prompt`, `Resolver problemas`, `Creativo`).
  - Panel de **Parámetros y contexto**: modelo, temperatura, máximo de tokens, tamaño de ventana de contexto, instrucciones de sistema opcionales y medidor estimado.
  - Adjuntos seguros de archivos de texto/código (≤ 256 KB UTF-8) e imágenes (≤ 4 MB, sin metadatos EXIF/XMP).
  - Exportación en **JSON** o **Markdown** e importación desde JSON.
  - Renderizado Markdown GFM seguro con resaltado de sintaxis y botón para copiar bloques de código.
- **Imagine:**
  - Operaciones: `Texto → Imagen`, `Img → Img` (con control de `denoise`) y `Escalar`.
  - Perfiles de workflow: `BasePlate` (2 pasos + escalado) y `FastPlate` (1 paso).
  - Ajustes avanzados: prompt negativo, pasos, CFG, sampler, scheduler y semilla reproducible.
  - Cola persistente con progreso y recuperación por identificador externo; el trabajo conserva el modo de proveedor al crearse. La cancelación devuelve créditos locales retenidos una vez y retira trabajos pendientes propios cuando es posible; no usa la interrupción global de ComfyUI y un trabajo activo puede terminar externamente.
- **Biblioteca:**
  - Pestaña **Imágenes**: búsqueda (prompt, negativo, etiqueta o semilla), filtro por estilo, favoritos, etiquetas editables, exportación de metadatos JSON, reutilización directa en Imagine / Img2Img / Escalar y eliminación segura.
  - Pestaña **Plantillas**: prompts reutilizables para Chat, Imagine o Sistema con lanzamiento en un clic.
- **Proveedores:**
  - Estado y capacidades reales de los motores activos de chat e imagen.
  - Botón **Ejecutar diagnóstico** para probar conectividad, latencia y modelos/checkpoints disponibles.
  - Lista de presencia de variables de servidor (nunca muestra valores de claves API).

## 3. Configuración de proveedores reales

Copia `.env.example` a `.env.local` y ajusta únicamente las variables necesarias en el servidor:

| Proveedor | Variables mínimas |
|---|---|
| Groq | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL` |
| Gemini | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| OpenRouter | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
| Ollama (local) | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=ollama`, `LOCAL_CHAT_MODEL` (`LOCAL_CHAT_URL=http://127.0.0.1:11434`) |
| LM Studio / compatible | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=openai-compatible`, `LOCAL_CHAT_MODEL` (`LOCAL_CHAT_URL=http://127.0.0.1:1234/v1`) |
| ComfyUI (local) | `LUMORA_IMAGE_MODE=live`, `COMFYUI_URL=http://127.0.0.1:8188` |

Por defecto, Apertelis impide activar a la vez un LLM local y ComfyUI real para evitar competencia de VRAM.

## 4. Copias de seguridad y migraciones

- **Aplicar migraciones:** `npm run db:migrate` (idempotente y protegida con checksum SHA-256).
- **Verificar migraciones y copias:** `npm run db:verify-migrations`.
- **Crear copia en caliente:** `npm run db:backup` (genera una copia verificada con `VACUUM INTO` y `PRAGMA integrity_check` en `.lumora/backups/`). Conserva el almacén y las copias en una carpeta privada; comprueba las ACL en Windows, no hay cifrado en reposo. Consulta [privacidad local y exportación de imágenes](PRIVACIDAD-LOCAL.md) y [límites de seguridad local (EN)](LOCAL-SECURITY-BOUNDARIES.md).

## 5. Solución de problemas

- **Error 401 al usar APIs:** abre primero `/` o `/api/me` para inicializar la sesión.
- **Error 503 al activar chat local y ComfyUI juntos:** desactiva uno de los dos modos o, si tienes suficiente VRAM, define `LUMORA_ALLOW_CONCURRENT_LOCAL_GPU=1`.
- **ComfyUI no disponible:** comprueba el puerto real de tu motor local (p. ej. `http://127.0.0.1:8188`); en COMFYUI_URL usa la IP loopback literal, no `localhost` ni IPs remotas. Revisa **Proveedores → Ejecutar diagnóstico**.
- **Cerrar sesiones abiertas en otros navegadores:** abre **Perfil → Cerrar todas las sesiones**.

## Conectar ComfyUI local en Windows

La demo mock no requiere instalar ComfyUI. Para generar realmente, configura tu propio motor y pesos compatibles; no se incluyen modelos, claves ni Comfy Cloud. Consulta la [guía completa de instalación y workflows del README](../README.md#connect-local-comfyui-on-windows-optional).

1. Instala Comfy Desktop desde [la descarga y guía oficiales](https://docs.comfy.org/installation/desktop/install), elige una compilación local en este PC y abre su panel/logs para identificar la dirección real. Alternativa: [Portable oficial Windows](https://docs.comfy.org/installation/comfyui_portable_windows), paquete adecuado a tu GPU; extrae y ejecuta el lanzador correspondiente. Portable normalmente indica 127.0.0.1:8188; Desktop puede usar otro puerto. Mantén el motor local, sin acceso LAN.
2. En la instalación activa usa la carpeta de modelos (Portable: ComfyUI/models/checkpoints, loras y upscale_models; Desktop: carpetas del build o Storage). Para la primera prueba, **General + FastPlate** solo necesita un checkpoint SDXL compatible, por ejemplo el archivo Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors de la [página del autor](https://huggingface.co/RunDiffusion/Juggernaut-XL-v9), si aceptas sus términos. Revisa las licencias y requisitos de VRAM; no se incluye ningún peso. Otras combinaciones y los nombres exactos constan en el README.
3. En PowerShell consulta el servidor propio (sustituye el puerto por el real):

```powershell
$comfy = 'http://127.0.0.1:8188'
Invoke-RestMethod -Uri "$comfy/system_stats" -TimeoutSec 5
(Invoke-RestMethod -Uri "$comfy/object_info/CheckpointLoaderSimple" -TimeoutSec 5).CheckpointLoaderSimple.input.required.ckpt_name[0]
```

4. Desde la raíz de la fuente de Apertelis, con las versiones Node/npm indicadas en el README, abre otra consola PowerShell. Configura un store **nuevo** y deja el chat en simulación. Ajusta el puerto y nombre del modelo a los valores reales comprobados:

```powershell
$env:LUMORA_AI_MODE = "mock"
$env:LUMORA_CHAT_MODE = "mock"
$env:LUMORA_IMAGE_MODE = "live"
$env:LUMORA_STORE = "comfy-local-review"
$env:COMFYUI_URL = "http://127.0.0.1:8188"
$env:COMFYUI_CHECKPOINT_DEFAULT = "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"
$env:NEXT_TELEMETRY_DISABLED = "1"
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run db:migrate
npm.cmd run build
npm.cmd start
```

5. En la URL local del estudio, abre Proveedores y ejecuta diagnóstico. Confirma ComfyUI local, no Simulación offline. En Imagine, Texto → Imagen, General, FastPlate (1 paso) y un prompt sencillo. Verifica una imagen real en Biblioteca. La disponibilidad del servidor no implica que la inferencia esté probada con tu GPU o modelo; Img→Img/Escalar seleccionan una imagen de tu biblioteca y el escalado requiere un modelo compatible. Si falta un peso o se agota VRAM, consulta consola y nombres exactos; usa FastPlate o mock, no abras el puerto a Internet. Para volver a mock, detén tu servidor, configura LUMORA_IMAGE_MODE=mock y un store de prueba separado. No reutilices colas entre modos y no interrumpas trabajos ajenos.

Workflows incluidos y usados directamente por Apertelis: [BasePlate](../workflows/BasePlate.json), [FastPlate](../workflows/FastPlate.json), [Img2Img](../workflows/Img2Img.json) y [Upscale](../workflows/Upscale.json). Son grafos JSON **formato API** (sin layout de lienzo), no pesos ni una plantilla GUI maquetada; no necesitas importarlos a mano. Los frontends recientes admiten formato API sin disposición visual original, pero aquí no se ha verificado la importación GUI en cada versión. No sustituyas esos archivos por un JSON de lienzo arbitrario: la integración depende de IDs y tipos de nodo concretos. [Documentación oficial de formato API](https://docs.comfy.org/development/api-development/workflow-api-format). Usa exclusivamente tus modelos, permisos y claves de proveedor si decides activar el chat cloud.
