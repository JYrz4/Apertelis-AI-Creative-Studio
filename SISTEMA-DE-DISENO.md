# Sistema de diseño de Apertelis

Apertelis combina una ilustración de horizonte de un castillo lejano en un valle, generada con IA y aprobada para el proyecto, su emblema y la tipografía Geist con una composición de estudio creativo. La aurora conecta las vistas. Los formularios, conversaciones y textos de lectura viven sobre superficies opacas para conservar el contraste.

## Fundamentos

| Rol | Tema oscuro | Tema claro | Uso |
|---|---|---|---|
| Fondo | `#10101b` | `#eeeff6` | Lienzo detrás de la aurora |
| Superficie de lectura | `#19192a` | `#fafaff` | Paneles, diálogos y formularios |
| Texto principal | `#f4f3fc` | `#19192b` | Títulos, contenido y acciones secundarias |
| Texto secundario | `#b7b6cc` | `#525669` | Instrucciones, fechas y metadatos |
| Acción principal | `#dccbff` | `#463795` | Enviar, generar y acceder |
| Foco | `#c9b2ff` | `#654bc7` | Contorno de teclado |
| Estado disponible | `#9ce9d2` | `#226b5c` | Estado del motor acompañado por texto |
| Error | `#ffa9b8` | `#a52c46` | Avisos y acciones destructivas acompañados por texto |

Las variables de `src/app/studio.css` son la fuente de verdad de ambos temas. `globals.css` conecta los tokens con Tailwind y mantiene la tipografía del contenido Markdown. El acento cálido se reserva para la portada y los accesos a imágenes. Las transparencias principales se limitan a la aurora y al sombreado sobre la fotografía.

- **Tipografía.** Geist para la interfaz y Geist Mono para fragmentos de código. La portada usa tamaño fluido de 45–105 px en escritorio. Los encabezados de vista usan 32–52 px, el cuerpo de interacción 14 px y los metadatos 11–13 px. Los números de saldo y proporción usan cifras tabulares.
- **Composición.** Margen fluido de 16–36 px en escritorio. Los paneles tienen un radio de 20 px, con un ajuste móvil para aprovechar el ancho. Las acciones principales miden al menos 44 px de alto. Los controles compactos mantienen icono, nombre accesible y foco visible.
- **Iconos.** Lucide mantiene una sola familia de trazos. Los iconos decorativos se ocultan a tecnologías de asistencia. Las acciones con icono solo aportan un nombre accesible.
- **Movimiento.** Transiciones breves para foco, selección, cambio de vista y miniaturas. Una única cinta CSS se mueve lentamente en escritorio. En móvil y con movimiento reducido la cinta es estática. Se respetan las preferencias del sistema también en diálogos e indicadores.

## Cómo diseñar una vista

| Superficie | Patrón |
|---|---|
| Inicio | Una portada editorial con dos acciones directas. Debajo se agrupan historial, imágenes y saldo. |
| Chat | Historial a la izquierda y conversación con compositor fijo. En móvil el historial se despliega localmente y la navegación principal pasa abajo. |
| Imagine | Parámetros a la izquierda y vista previa a la derecha. En móvil los parámetros y el resultado se apilan. El coste está en la acción de generación. |
| Galería | Búsqueda y conmutador de vista primero. Las acciones de cada tarjeta están disponibles sin depender del puntero. |
| Perfil y acceso | Diálogos compartidos sobre fondo sólido. El perfil agrupa identidad, saldo y ajustes. El acceso usa campos con etiquetas, gestores de contraseñas y acción de envío clara. |

Reutiliza `StudioHeading`, `StudioEmpty`, `StudioNotice`, `StudioDialog` y `CreditMeter` para mantener consistencia. Los diálogos delegan en Radix el foco interior y Escape. Usa controles nativos etiquetados para formularios y acciones reales para elementos interactivos. En carga, informa el estado con `role="status"`. En fallo, muestra un aviso y una acción concreta cuando exista recuperación. El estado vacío debe explicar qué encontrará la persona y cuál es su siguiente acción.

Conserva el motivo del castillo lejano en un valle y el emblema del proyecto al ampliar la interfaz. Comprueba legibilidad sobre cada recurso gráfico y evita repetir la portada, los acentos o los efectos de movimiento en cada panel.
