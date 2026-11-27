# Creator Studio guiado (canal sin rostro con NEX)

> Estado (2026-11-27): **prototipo local para prueba manual** en la rama `feat/creator-studio-guided`. Sin publicar ni desplegar. Pruebas automáticas y compilación no ejecutadas.

## Promesa de producto
El cliente paga para que NEX haga el trabajo y deja listo su canal en menos de 10 minutos: NEX investiga y recomienda, prepara el paquete, la persona elige y aprueba, y NEX produce y sigue el avance. Nunca se prometen ingresos. Conectar YouTube, publicar, gastar o activar un servicio de pago requiere aprobación explícita.

## Flujo actual
| Paso | Qué hace la persona | Qué entrega el prototipo |
|------|---------------------|--------------------------|
| 1. Elige | Un clic en la recomendación por defecto (o elige otra, la edita o propone la suya con solo el nombre) | Nicho, formato, narración y cadencia |
| 2. Aprueba | Un clic en **Aprobar paquete y ejecutar**; revisar el detalle es opcional | Estrategia, calendario de 4 semanas y videos con idea, título, descripción, guion, concepto de miniatura y plan |
| 3. Ejecución | Mira el estado | El pedido queda anotado en el navegador; cada trabajo figura **No disponible** |

## Criterios de Jeffrey (2026-11-27)
1. Temas, horas, prioridad, voz propia y personalización son **opcionales**; nada bloquea y no se piden aportes manuales.
2. Voz sintética por defecto; texto en pantalla o voz propia como opciones. Ningún nicho exige la voz del cliente ni la considera en el orden.
3. Un canal no es vender: la monetización es opcional, no se asumen productos ni ventas propias, y no se impone ninguna vía.
4. **Sin evidencia inventada.** Mientras no haya investigación real no se muestran demanda, competencia, potencial de ingresos, puntuaciones, actualizaciones simuladas ni métricas de ejemplo.
5. Editar algo aprobado le quita la aprobación y hay que volver a aprobar.

## Real frente a demostración
| Capacidad | Hoy |
|-----------|-----|
| Recomendación | **Regla fija** (temas, horas, tema sensible, esfuerzo supuesto) sobre seis ideas escritas a mano (`lib/creator-plan-demo.ts`) |
| Cadencia | Regla: sin horas, 2 videos/semana si el esfuerzo supuesto es de hasta 3 h; 1 si es mayor |
| Paquete | **Plantillas** (`lib/creator-plan.ts`); lo que debe ser real figura «NEX · pendiente» |
| Edición, aprobaciones, guardado | Real, solo en el navegador (`localStorage`, sin tenant) |
| Ejecutar | **No ejecuta nada**: solo anota la fecha del pedido |
| Investigación, redacción con IA, voz, video, miniaturas, edición, métricas, publicación | **No existen** |
| Criterios de monetización | Leídos el 2026-11-27 de la ayuda oficial; no se actualizan solos |

## Reutilizable en el repositorio
- `lib/ai/`: proveedores, presupuesto persistente y llamada controlada (ADR-0012, 0016, 0036). **Apagada**; sin prompts para canales.
- Conexión de YouTube de solo lectura (ADR-0038): **no conectada** y sin permisos de Analytics.
- Estudio manual v0 en `/marketing`: sigue igual y no comparte videos con este flujo (unificar al persistir).

## Lo que falta para hacerlo real
| Falta | Requiere |
|-------|----------|
| Investigación con fuentes y fecha (YouTube Data API y tendencias por validar) y su refresco programado (no hay cron ni colas) | ADR, credenciales, presupuesto |
| Redacción con IA con evals (fidelidad, no inventar, originalidad) y tope de gasto | `kyn-ai`, aprobación de gasto |
| Servicio que reciba el pedido de ejecución: voz, video, miniaturas, edición | Elegir herramientas, costo y derechos |
| Persistencia por empresa con RLS y auditoría de aprobaciones | `kyn-data`, ADR |
| Métricas reales (permiso de YouTube Analytics) y ajuste del plan | Ampliar ADR-0038 |
| Pruebas del flujo e idiomas (hoy solo español) | Trabajo pendiente |

## Cumplimiento a vigilar (ayuda oficial, leída el 2026-11-27)
- Programa de Partners: 1.000 suscriptores y además 4.000 horas válidas en 12 meses o 10 millones de vistas válidas de Shorts en 90 días, entre otros requisitos. La página anuncia cambios desde el 2027-02-01. Fuente: https://support.google.com/youtube/answer/72851
- No monetiza contenido masivo o de plantilla sin aporte original (que NEX debe aportar), ni personajes de IA presentados como expertos humanos en salud, leyes, finanzas o política. Fuente: https://support.google.com/youtube/answer/1311392

## Código
`app/(app)/marketing/creator/` · `lib/contracts/creator-plan.ts` · `lib/creator-plan.ts` · `lib/creator-plan-demo.ts`
