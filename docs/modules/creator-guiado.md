# Creator Studio guiado (plan de canal con NEX)

> Criterios de producto actualizados el 2026-11-27 (reglas 2 y 3). Estado: **prototipo local de demostración** en la rama `feat/creator-studio-guided`. Sin publicar ni desplegar. Pruebas automáticas no ejecutadas.

## Promesa de producto
El cliente paga para que NEX haga el trabajo y deja listo el plan de su canal en menos de 10 minutos. NEX investiga y refresca oportunidades, las ordena con evidencia y fecha, prepara el paquete completo, la persona aprueba, y NEX sigue el avance y ajusta. Nunca se promete llegar a la cima ni ingresos. Conectar YouTube, publicar, gastar o activar un servicio de pago requiere aprobación explícita.

## Flujo
| Paso | Qué hace la persona | Qué entrega KYNOVA | Tiempo objetivo (sin medir) |
|------|---------------------|--------------------|-----------------------------|
| 1. Punto de partida | Temas y presupuesto; voz sintética por defecto (la propia es opción); horas y prioridad (crear contenido, crecer audiencia o monetizar) opcionales | Perfil | ≈2 min |
| 2. Nicho | Elige, edita o propone | Recomendaciones ordenadas con señales, fecha, fuente, vías de ingreso y riesgos | ≈3 min |
| 3. Paquete | Revisa; aprueba por elemento o todo | Estrategia, calendario de 4 semanas, idea, título, descripción, guion, miniatura y plan por video | ≈4 min |
| 4. Progreso | Marca etapas y decide ajustes | Aprobaciones, producción, criterios de monetización, ajustes | continuo |

## Reglas
1. Aprobar no publica, no programa y no gasta. Editar algo aprobado le quita la aprobación.
2. Un video avanza de etapa con sus partes aprobadas. **El aporte personal nunca es requisito** (criterio de Jeffrey, 2026-11-27): la originalidad la aporta NEX con investigación, fuentes, análisis, demostraciones y revisión factual. La experiencia u opinión del cliente es personalización opcional. Mientras eso no exista, todo video se muestra "sin verificar" y nunca como listo para publicar.
3. **Crear un canal no es vender** (mismo criterio): la prioridad es opcional y no se pregunta cómo ganar dinero. NEX recomienda después las vías que encajen: anuncios, patrocinios, afiliados (productos de terceros), productos o servicios propios (solo si existen o se deciden crear) o referidos de terceros. Ninguna se impone, tampoco la membresía o los referidos de KYNOVA. Los ingresos solo pesan en el orden si la persona prioriza monetizar.
4. Un nicho propuesto o editado no hereda evidencia que no le corresponde.
5. Las horas semanales son opcionales y no bloquean ningún paso. Sin ellas, la cadencia se sugiere según el nicho (hoy una regla de demostración: 2 videos por semana si el esfuerzo estimado es de hasta 3 h por video; 1 si es mayor) y el ajuste se calcula solo con temas y voz. En un canal sin rostro la voz sintética es la predeterminada.
6. **Ningún nicho exige la voz del cliente** (criterio de Jeffrey, 2026-11-27). La voz no puntúa en el orden: el formato se adapta a voz sintética (predeterminada), a texto en pantalla sin voz o, solo si la persona la elige, a su propia voz. La voz sintética y los textos en pantalla son trabajo pendiente de NEX; ninguna opción es tarea ni bloqueo.
7. No se muestran cifras de ingresos sin una fuente que las respalde.

## Real frente a demostración
| Capacidad | Hoy |
|-----------|-----|
| Respuestas, ajuste al cliente (reglas), edición, aprobaciones, etapas, guardado | Real, solo en el navegador (`localStorage`, sin tenant) |
| Demanda, competencia, ingresos, evidencia, fechas de la muestra | **Inventado** (`lib/creator-plan-demo.ts`) |
| Actualización periódica | **Simulada** con un botón entre dos muestras; no hay tarea programada |
| Estrategia, ideas, títulos, descripciones, guiones, miniaturas | **Plantillas** (`lib/creator-plan.ts`); ningún modelo |
| Imágenes de miniatura y videos | No se producen; solo el concepto y el plan |
| Voz sintética y textos en pantalla | **No se generan**: pendientes de NEX |
| Investigación, fuentes, análisis, demostraciones y revisión factual de cada video | **No existen**: se muestran como trabajo de NEX no disponible |
| Vías de monetización por nicho | **Inventadas** junto con la muestra |
| Métricas de audiencia | **Ficticias** y ocultas hasta pedirlas |
| Aprendizaje de NEX | **No existe**: una regla fija reordena el calendario |
| Criterios de monetización | Leídos el 2026-11-27 de la ayuda oficial; no se actualizan solos |

## Lo que existe en el repositorio y se puede reutilizar
- `lib/ai/`: capa de proveedores, presupuesto persistente y llamada controlada (ADR-0012, 0016, 0036). **Apagada**; solo hay un prompt en borrador (`nex.nex.first-work-draft`), ninguno para canales.
- Conexión de YouTube de solo lectura (ADR-0038): nombre e id del canal. Desplegada en Preview, **no conectada** y sin permisos de Analytics.
- Estudio manual v0 en `/marketing`: sigue igual; el plan guiado todavía no le entrega sus videos (dos lugares para los videos: unificar al persistir).

## Lo que falta para hacerlo real
| Falta | Detalle | Requiere |
|-------|---------|----------|
| Servicio de investigación | Debe devolver un `ResearchSnapshot` con `kind: "live"` (`lib/contracts/creator-plan.ts`). Fuentes a validar: YouTube Data API (cuota y términos) y una fuente de tendencias; ingresos solo como estimación con método declarado | ADR, credenciales, presupuesto |
| Refresco periódico | Tarea programada: `wrangler.jsonc` no tiene cron ni colas; guardar historial de muestras | ADR e infraestructura |
| Trabajo de originalidad por video | Investigar, citar fuentes, analizar, demostrar y verificar hechos; sin esto ningún video debe darse por publicable | Servicio de investigación y redacción con IA, evals de fidelidad |
| Redacción con IA | Capacidad y prompts en `prompts/` con evals (fidelidad, no inventar, originalidad), modelo elegido y tope de gasto por empresa | `kyn-ai`, aprobación de gasto |
| Persistencia por empresa | Perfil, plan, aprobaciones y auditoría con RLS | `kyn-data`, migración, ADR |
| Métricas reales | Permiso de lectura de YouTube Analytics además del actual; consentimiento y verificación de Google | Ampliar ADR-0038 |
| Aprendizaje | Definir qué métrica cambia qué decisión, con aprobación antes de aplicar | Datos reales primero |
| Producción de video, voz y miniaturas | Elegir herramientas; costo y derechos de uso | Decisión de producto y gasto |
| Idiomas | La pantalla guiada está solo en español (el resto de la app tiene 8) | Traducción |

## Cumplimiento a vigilar (ayuda oficial, leída el 2026-11-27)
- Programa de Partners: 1.000 suscriptores y además 4.000 horas válidas en 12 meses o 10 millones de vistas válidas de Shorts en 90 días; también políticas, país disponible, sin faltas, verificación en dos pasos, funciones avanzadas, AdSense y revisión. La página anuncia cambios desde el 2027-02-01. Fuente: https://support.google.com/youtube/answer/72851
- No monetiza contenido masivo o de plantilla sin aporte original, ni personajes de IA presentados como expertos humanos en salud, leyes, finanzas o política. Fuente: https://support.google.com/youtube/answer/1311392

## Código
`app/(app)/marketing/creator/` · `lib/contracts/creator-plan.ts` · `lib/creator-plan.ts` · `lib/creator-plan-demo.ts`
