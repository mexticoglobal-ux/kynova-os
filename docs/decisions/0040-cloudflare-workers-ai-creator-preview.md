# ADR-0040: Cloudflare Workers AI para guiones de Creator en Preview

| Campo           | Valor                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------- |
| **Estado**      | Aprobado para integración en Preview; pendiente de evals y activación de una empresa de prueba |
| **Fecha**       | 2026-11-29                                                                                     |
| **Decisor**     | Jeffrey Hernandez                                                                              |
| **Etiquetas**   | ia · cloudflare · preview · costes                                                             |
| **Relacionado** | ADR-0036, ADR-0039                                                                             |

## Decisión

Creator usará el binding `AI` de Cloudflare Workers AI desde el consumidor de la cola en Preview. El modelo inicial es `@cf/zai-org/glm-4.7-flash`, llamado mediante AI Gateway con el identificador `default`, sin caché y sin recoger logs del prompt. No se requiere una clave de OpenAI ni otra clave de proveedor.

El identificador interno continúa siendo `gw-fast-1`; la selección del proveedor y del modelo de infraestructura vive en `lib/ai/providers.ts`. La llamada continúa pasando por `lib/ai/controlled-call.ts`: comprueba longitud, reserva el presupuesto persistente del tenant antes de llamar, permite un solo intento y registra el coste estimado según la tarifa pública del modelo.

El binding se declara solo dentro de `env.preview` de Wrangler. Producción y el Worker raíz local no reciben este binding por defecto.

## Costes y límites

Cloudflare publica para el modelo elegido $0.060 por millón de tokens de entrada y $0.40 por millón de salida. Workers AI incluye 10.000 Neurons al día; en el plan gratuito, superar el límite bloquea las solicitudes. En Workers Paid, el uso superior al cupo se factura. Por eso la cuota gratuita no se trata como garantía de coste cero: la reserva de presupuesto de KYNOVA sigue siendo obligatoria y el saldo disponible del tenant debe cubrir la estimación. Tarifa consultada en la documentación oficial de Cloudflare el 2026-11-30.

## Seguridad y activación

- El modelo solo recibe los campos del video aprobado por la empresa; no se envía información de otras empresas.
- La llamada usa el binding del Worker y no expone credenciales al navegador.
- La cola permanece apagada para generación mientras el prompt siga en borrador.
- Antes de activar la generación se requieren evals en verde, presupuesto de prueba disponible y `NEX_AI_CREATOR_TENANT` igual al tenant de prueba.
- Este ADR no activa un modelo, no ejecuta evals, no autoriza gasto fuera del cupo gratuito y no despliega cambios.

## Consecuencias

- No hay dependencia de una cuenta ni una clave de OpenAI para el piloto.
- El primer despliegue de la integración debe limitarse a Preview.
- Si el cupo diario de Cloudflare se agota, la generación falla de forma cerrada; no se cambia automáticamente a un proveedor de pago.
- Cambiar de modelo requiere actualizar la tarifa, revisar las evals y confirmar los límites vigentes de Cloudflare.
