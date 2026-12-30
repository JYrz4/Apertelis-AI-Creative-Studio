# Caso práctico: flujo creativo offline y persistencia

**Apertelis — AI Creative Studio.** Demostración reproducible de un flujo real de aplicación sobre motores simulados, validado el 30/12/2026. No acredita inferencia IA ni calidad artística.

## Objetivo

Preparar una idea visual de un observatorio, guardarla como plantilla reutilizable, simular una generación de imagen, recuperar el resultado después de reiniciar el servidor y demostrar que otra sesión anónima no puede acceder a sus contenidos. Esto permite examinar arquitectura HTTP, streaming SSE, cola e idempotencia, SQLite, sesiones, propiedad, créditos simulados y diagnóstico.

- Base probada: [v1.0.0-rc.2](https://github.com/JYrz4/Apertelis-AI-Creative-Studio/releases/tag/v1.0.0-rc.2), commit [2e9dff5](https://github.com/JYrz4/Apertelis-AI-Creative-Studio/commit/2e9dff56728f05fc2267380e16f869606b918d9d).
- Entorno: Linux, Node.js 24.24.0, npm 11.21.3, Next.js 16.5.3.
- Datos íntegramente sintéticos. Sin GPU, API keys, cuentas reales, motores externos o pesos de modelos.

La plantilla es «Un observatorio minimalista sobre una montaña al anochecer». Se seleccionan General, FastPlate, Texto → Imagen, 1:1 y semilla 42. El proveedor mock produce deliberadamente un PNG uniforme; no representa el observatorio ni es una ilustración inferida.

## Evidencia ejecutada en la aplicación compilada

| Aceptación | Esperado | Obtenido |
|---|---|---|
| Entrada HTTP y sesión limpia mock | HTML del estudio, 100 créditos invitados | PASS |
| Chat SSE | meta, delta y done; conversación persistida, saldo 90 | PASS |
| Plantilla reutilizable | 1 plantilla Imagine con el prompt dado | PASS |
| Imagen mock y repetición | 1 id de trabajo, 1 PNG 1024 × 1024, semilla 42, saldo 65 | PASS |
| Aislamiento por propietario | Invitado B: 0 imágenes, plantillas y conversaciones; imagen y modificación ajena HTTP 404 | PASS |
| Reinicio del servidor | misma imagen y SHA-256, etiqueta/favorito conservados, 1 conversación, 1 plantilla, saldo 65 | PASS |
| Diagnóstico | chat e imagen simulados, sin claves configuradas ni valores de claves | PASS |

**7/7 criterios aprobados.** Consultar [resultado estructurado](evidence/case-result.json) y [salida PNG sintética](evidence/mock-output.png). La prueba usa aserciones; cualquier desviación devuelve error (código distinto de cero). El store aleatorio temporario es propio del test y se elimina al terminar; no se distribuyen SQLite, tokens de sesión, credenciales u otros datos privados.

Validación complementaria: instalación a partir del lockfile, build de producción, migraciones y backup 001→005, idempotencia, integridad del backup y comprobación de checksum, además de **18/18 pruebas existentes enfocadas** (chat-studio, persistence y library-prompts; 0 fallos/omisiones). No equivale al total del CI de release, cuya verificación Linux de 85 tests consta en las notas de publicación.

## Reproducir la prueba automatizada

En una copia limpia de la release exacta, nunca en una instalación que contenga datos reales:

```sh
git clone --branch v1.0.0-rc.2 --depth 1 https://github.com/JYrz4/Apertelis-AI-Creative-Studio.git
cd Apertelis-AI-Creative-Studio
git rev-parse HEAD    # 2e9dff56728f05fc2267380e16f869606b918d9d
npm ci --ignore-scripts --no-audit --no-fund
export NEXT_TELEMETRY_DISABLED=1 LUMORA_AI_MODE=mock LUMORA_CHAT_MODE=mock LUMORA_IMAGE_MODE=mock
npm run build
# Copiar el script enlazado debajo a tests/e2e/portfolio-case.mjs
export PORTFOLIO_EVIDENCE="$PWD/../apertelis-case-evidence"
node tests/e2e/portfolio-case.mjs
```

[Script reproducible](../../tests/e2e/portfolio-case.mjs). Este script se añadió después de la release; si trabajas en una copia que ya incluye el caso, no hace falta copiarlo. El helper incluido en la release genera un store de prueba aleatorio, migra, arranca en loopback con puerto libre y lo cierra al finalizar. Usa un directorio de evidencia nuevo para no sobreescribir resultados. Evita ejecutar durante el cambio de período de créditos diarios a las 08:00 UTC, pues se espera un saldo invariable durante la prueba.

En PowerShell usa `npm.cmd` si procede; establece `$env:NEXT_TELEMETRY_DISABLED="1"`, `$env:LUMORA_AI_MODE="mock"`, `$env:LUMORA_CHAT_MODE="mock"`, `$env:LUMORA_IMAGE_MODE="mock"` y `$env:PORTFOLIO_EVIDENCE=(Join-Path (Get-Location) "../apertelis-case-evidence")`. Ejecuta los mismos comandos Node en la raíz de la copia. Es una reproducción propuesta en Windows, no una nueva validación de Windows de este caso.

## Recorrido manual de interfaz equivalente (pendiente de validación visual nueva)

En una copia aislada con store nuevo, completa la [demo oficial del README](../../README.md#offline-demo-quickstart-no-gpu-no-api-keys). No reutilices datos personales.

1. Abre Inicio → Chat, envía «Organiza en una lista una idea visual de un observatorio de montaña.» Comprueba la insignia simulada.
2. Biblioteca → Plantillas → Nueva plantilla. Título Observatorio de montaña, categoría Imagine, el prompt de arriba y etiqueta portfolio-demo; guarda y pulsa Usar en Imagine.
3. En Imagine, elige General, FastPlate, 1:1 y semilla 42. Genera; debe aparecer una previsualización sintética, no una ilustración IA.
4. Biblioteca: amplía la imagen, guarda etiqueta portfolio-demo y marca favorito. Comprueba que otra sesión en perfil independiente no tiene esa imagen ni plantilla.
5. Cierra y vuelve a arrancar la app manteniendo store y navegador de la sesión original; confirma persistencia. Proveedores → Ejecutar diagnóstico y verifica Simulación offline.

Las nuevas pruebas corresponden al HTML servido y a HTTP/API. El recorrido visual no se pudo ejecutar en el entorno de este caso porque el Chromium disponible carecía del binario y la descarga de Playwright no estaba accesible. Esto no sustituye la verificación visual y tampoco representa aceptación manual de Windows. El modo mock explícito evita la inferencia externa, pero no se realizó captura independiente de tráfico de red de servidor. Los créditos son estado local de simulación, no unidades de Colab ni gasto monetario.

## Competencias demostradas

Arquitectura de aplicación web, contratos HTTP y streaming, persistencia SQLite, gestión idempotente de trabajos, aislamiento por sesión, pruebas de regresión y documentación reproducible. Para acreditar generación real, hace falta una validación independiente con un motor/modelo autorizado y hardware compatible; esta prueba no realiza esa inferencia.
