# Programa de Partners vigente

**Actualizado:** 2026-12-02  
**Fuente de decisión:** ADR-0019 y aprobación posterior del propietario. La propuesta anterior de reparto general 80/20 y sus rangos sugeridos para categorías de Partners queda supersedida para las comisiones recurrentes de referidos.

## Comisión recurrente aprobada

La comisión se calcula sobre la membresía que KYNOVA efectivamente cobró por cada cliente referido elegible. Solo genera comisión un cliente activo y al día en sus pagos. El nivel depende de la cantidad total de clientes referidos activos que están pagando.

| Nivel      | Clientes activos pagando | Comisión mensual |
| ---------- | -----------------------: | ---------------: |
| Registered |                     1–10 |              5 % |
| Silver     |                    11–21 |              6 % |
| Gold       |                    22–35 |              7 % |
| Platinum   |                    36–75 |              8 % |
| Diamond    |                   76–150 |              9 % |
| Strategic  |                151 o más |   10 % negociado |

Reglas por cliente referido:

- Comisión durante un máximo de 12 meses desde su primer periodo pagado.
- Una pausa por falta de pago detiene la comisión. Si acumula tres meses sin pagar, pierde permanentemente la elegibilidad aunque vuelva después.
- Cada comisión espera 7 días antes de liberarse, para revisar reclamos, fraude, reembolsos y contracargos iniciales. Los contracargos tardíos todavía pueden producir ajustes.
- Retiro mínimo de US$100 acumulados. Una persona solicita; otra distinta aprueba; una tercera registra el pago con referencia externa.
- Strategic exige una referencia de acuerdo negociado.

## Otras categorías de Partners

Sales, Implementation, Consulting, Technology, Investment, Marketplace, Academy, AI y Enterprise son relaciones distintas. Sus honorarios, ingresos compartidos o participación se negocian por proyecto o contrato. No tienen porcentajes estándar aprobados y no se suman automáticamente a la comisión por referidos.

El programa de referidos que un cliente configure para vender sus propios productos es otro flujo y se mantiene separado de KYNOVA Partners.

## Control financiero y estado técnico

- Billing debe ser la fuente del importe realmente cobrado; no se calcula comisión sobre pagos pendientes.
- La comisión se registra y audita antes de liberar dinero. Los medios externos de payout están desconectados; las transferencias solo pueden anotarse manualmente con su referencia.
- No existe un reparto general del 20 % para distribuir entre Partners. Tampoco se asigna ese porcentaje a gastos. KYNOVA mantiene un objetivo de conservar el 80 % de la cuota, todavía no validado como margen neto después de comisiones, pasarela, IA, infraestructura, soporte e impuestos.
- El motor de comisiones está modelado en código y tiene controles de elegibilidad. Billing y los proveedores de pago aún no alimentan un proceso de cobro y payout real de punta a punta.

Véase `docs/decisions/0019-programa-de-partners-comisiones-recurrentes-sobre-billing.md` para las reglas completas y `docs/notes/pagos-y-referidos-por-flujo-2026-12-01.md` para separar los dos programas de referidos de los cobros.
