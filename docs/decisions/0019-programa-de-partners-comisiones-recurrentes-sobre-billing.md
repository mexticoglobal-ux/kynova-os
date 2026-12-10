# ADR-0019: Programa de Partners con comisiones recurrentes calculadas sobre lo que Billing cobró

| Campo              | Valor                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| **Estado**         | Aceptado para la regla comercial; despliegue y pagos reales pendientes |
| **Fecha**          | 2026-11-10                                                             |
| **Decisores**      | Jeffrey Hernandez                                                      |
| **Etiquetas**      | partners · referidos · comisiones · multiempresa · auditoría           |
| **Sustituye a**    | —                                                                      |
| **Sustituido por** | —                                                                      |

## Contexto

El Centro de Referidos (ADR anterior, Sprint 8) es un programa de afiliados genérico con comisión única por venta. KYNOVA necesita su programa oficial de Partners: personas o empresas que traen clientes y ganan una **comisión mensual recurrente** sobre la membresía que cada cliente paga, con niveles, ventana de validación y retiro mínimo. Sin modificar KOE, NEX, Gateway, Runtime ni Backend Core, y sin conectar ningún medio de pago.

## Decisión

1. **Un reductor propio y puro** (`lib/contracts/platform/partners.ts`, `reducePartners`), multiempresa: todo registro lleva `tenantId` de la empresa que corre el programa y todo evento se valida contra esa empresa. Reutiliza `makeCode`, `linkFor`, `normalizeEmail` (Referidos), `fraudSignals`, la regla de «solo personas» (`actors.ts`) y los pagos de Billing. No se tocó el Centro de Referidos.
2. **Niveles por clientes activos que pagan:** Registered 1–10 (5 %), Silver 11–21 (6 %), Gold 22–35 (7 %), Platinum 36–75 (8 %), Diamond 76–150 (9 %) y Strategic 151+ (10 %, negociado). Los cinco máximos son configurables por una persona administradora, deben ser enteros positivos estrictamente ascendentes y aplican a facturas futuras. Strategic exige referencia de acuerdo negociado. El nivel mostrado se calcula desde el recuento actual de clientes activos; no se puede asignar manualmente otro nivel ordinario.
3. **Base de cálculo = pago recibido.** Solo una factura de membresía realmente pagada genera comisión (no impuestos o saldos no cobrados, salvo que Billing incluya esos importes en el total cobrado). El porcentaje se fija al procesar ese pago; cambios posteriores de nivel no reescriben comisiones ya generadas.
4. **Actividad y retorno:** una comisión por factura cobrada mientras el cliente referido está activo y al día, nunca dos veces para la misma factura. Al quedar vencido, se pausa y no genera comisión. Si vuelve a pagar antes de cumplir tres meses desde la pausa, puede reanudar comisiones dentro de su ventana original. Al cumplir tres meses sin pago, su elegibilidad queda deshabilitada permanentemente, aunque vuelva a pagar. Cancelar también la deshabilita.
5. **Límite por cliente:** como máximo 12 meses desde el inicio del primer período de membresía pagado; las renovaciones posteriores a la fecha límite no generan comisión. Una pausa no extiende el plazo.
6. **Revisión de riesgo:** una comisión espera siete días desde el pago antes de pasar a aprobada y entrar al saldo retirable. Esto permite revisar reembolsos, reclamos y contracargos iniciales, pero no elimina contracargos tardíos; estos generan un ajuste negativo recuperable del siguiente pago. No se promete riesgo cero.
7. **Cambio de plan:** la comisión del período ya pagado se **recalcula** (en el lugar mientras valida; como ajuste positivo o negativo después) y las siguientes salen del nuevo monto.
8. **Retiro:** mínimo USD 100 acumulados. Una persona solicita, **otra distinta** aprueba y una tercera, distinta de ambas, registra el pago con referencia externa. NEX y el sistema nunca.
9. **Medios de pago:** MakaPay, Payoneer, PayPal, Stripe y Osmo solo existen como interfaz (`PayoutRailAdapter`, `connected: false`); el reductor los rechaza. `manual` (transferencia fuera de la plataforma) es el único utilizable.
10. **Auditoría y Event Bus:** cada evento aceptado deja una entrada en `audit`, con la forma que el conector del Backend Core ya lee. La prueba lo envuelve con `Connector` y comprueba eventos por empresa, auditoría central y cobertura, **sin cambiar el Backend Core**.
11. **RLS y persistencia:** `PARTNER_TABLES` describe tablas por empresa; el estado actual del preview se almacena como snapshot versionado con comparación y RLS. La migración nueva del flujo Creator no forma parte de este programa ni se considera aplicada en el proyecto real.
12. **Panel:** existe un centro de Partners para administrar umbrales, acuerdos Strategic, partners, clientes, comisiones y retiros; los conectores de pago listados no están integrados.

## Consecuencias

- **Pendiente:** comprobar en entorno controlado el ciclo completo de Billing con Partner snapshot y aislar su persistencia; crear `/r/{código}` con protección anti-abuso; definir impuestos, disputas, reversos, elegibilidad legal, moneda y política de retención; conectar un proveedor de payout tras evaluación y decisión separadas.
- **Límites:** la revisión de siete días no impide un contracargo tardío. El programa debe conservar la evidencia del pago y soportar ajustes/reconciliación; no se debe marcar una comisión como pagada automáticamente.

## Referencias

ADR-0009 (niveles de autonomía), ADR-0014 (integración con el Backend Core), ADR-0017/0018, `lib/contracts/platform/partners.test.ts`.
