# ADR-0043: Topes de IA incluidos por paquete

| Campo            | Valor                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| **Estado**       | Aceptado como modelo financiero inicial; conectado en Supabase de desarrollo por periodo comercial |
| **Fecha**        | 2026-12-03                                                                                         |
| **Decisor**      | Jeffrey Hernandez                                                                                  |
| **Etiquetas**    | precios · IA · partners · margen                                                                   |
| **Relacionados** | ADR-0019, ADR-0036 y ADR-0037                                                                      |

## Decisión

Definir un tope mensual de gasto de modelos de IA para cada plan. El tope deja espacio para conservar el objetivo del 80 % de la cuota cuando se calculan en conjunto la comisión Partner máxima del 10 %, el procesamiento PayPal publicado para Costa Rica de 5,40 % + US$0,30, y una reserva operativa provisional del 3 %.

`tope de IA = max(0, cuota × 1,6 % − US$0,30)`

Los topes se guardan en microdólares en `lib/ai/plan-quotas.ts`; los límites de llamadas mensuales toman los límites `aiTasks` ya existentes en el catálogo. Resultado:

| Plan         | Cuota mensual | Tope IA mensual | Tareas IA/mes según catálogo |
| ------------ | ------------: | --------------: | ---------------------------: |
| Starter      |        US$249 |         US$3,68 |                          300 |
| Professional |        US$599 |         US$9,28 |                        3.000 |
| Business     |      US$1.500 |        US$23,70 |                       15.000 |
| Enterprise   |    Cotización |      Cotización |                   Cotización |

Los importes son presupuestos máximos, no costos prometidos ni margen neto medido. La reserva operativa del 3 % es una hipótesis explícita para este primer cálculo. Las tareas del catálogo no equivalen necesariamente a llamadas de modelo: un workflow puede consumir varias. El tope debe revisarse cuando haya facturas propias de proveedores, tarifas finales de MakaPay/PayPal, devoluciones, impuestos, costo de infraestructura y datos reales de soporte. La prueba gratuita de dos días no recibe una asignación comercial incluida.

## Precios de referencia para el estimador

Se corrige el precio de entrada de GLM-4.7-Flash a US$0,0605/M tokens y se conserva US$0,40/M de salida según la ficha oficial de Cloudflare. El modelo de razonamiento del registro usa `claude-opus-5` a US$5/M entrada y US$25/M salida, tarifa de lista oficial de Anthropic. Son precios de lista de referencia; la cuenta y la factura real mandan.

## Alcance y estado de activación

Las migraciones `20261204032618_link_ai_budgets_to_paid_periods` y `20261204032710_allow_unknown_plan_internal_costs` vinculan cada tope de `ai_budget_periods` al `billing_period_id` y crean el presupuesto en la misma transacción que aplica un pago confirmado. Las reservas, liquidaciones, liberaciones y vencimientos apuntan a ese mismo periodo, incluso si la llamada termina después de una renovación. Sin suscripción solo se admite una asignación manual del mes UTC para tenants de prueba. En el proyecto de desarrollo se sembraron las versiones iniciales de Starter, Professional y Business con `included_calls = NULL`: las tareas incluidas no se hacen pasar por llamadas a proveedores. El coste interno sin medición queda `NULL`, no se informa falsamente como cero.

Los límites de 300/3.000/15.000 tareas continúan como prestaciones del catálogo y **no se descuentan todavía mediante un contador de tareas**. La ruta NEX usa la reserva monetaria por intento; flujos que no pasan por ella no pueden consumir modelos con este tope. La prueba gratis no recibe asignación comercial incluida.

## Fuentes

- [Cloudflare: GLM-4.7-Flash](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/) — consulta 2026-12-03.
- [Anthropic: lanzamiento y precio de Claude Opus 5](https://www.anthropic.com/news/claude-opus-5) — consulta 2026-12-03.
- [PayPal Costa Rica: comisiones comerciales](https://securepayments.paypal.com/cr/business/paypal-business-fees?locale.x=es_CR) — consulta 2026-12-03.
