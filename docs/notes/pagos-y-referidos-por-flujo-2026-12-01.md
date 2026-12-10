# Pagos y referidos de KYNOVA

**Actualizado:** 2026-12-02  
**Uso:** referencia interna para mantener separados los cobros, las comisiones de KYNOVA y los programas de referidos de cada cliente.

## Tres flujos separados

| Flujo                 | Qué cubre                                                                       | Estado                                                        |
| --------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Suscripción KYNOVA    | Cuota mensual que paga el cliente por KYNOVA                                    | Precios en catálogo; pasarela y cobro real aún no conectados  |
| Partners de KYNOVA    | Comisión recurrente por clientes que un Partner refiere a KYNOVA                | Matriz aprobada y motor modelado; payout externo no conectado |
| Referidos del cliente | Programa que una empresa cliente configura para sus propios productos/servicios | Módulo separado; no se mezcla con Partners de KYNOVA          |

## Precios vigentes de KYNOVA

| Plan         |           Precio mensual |
| ------------ | -----------------------: |
| Starter      |                   US$249 |
| Professional |                   US$599 |
| Business     |           Desde US$1,500 |
| Enterprise   | Cotización personalizada |

Prueba de KYNOVA acordada: 2 días. El catálogo y el flujo de facturación siguen simulados; no hay un proveedor que cobre esas cuotas todavía.

## Programa recurrente de Partners

| Nivel      | Clientes referidos activos que pagan | Comisión mensual |
| ---------- | -----------------------------------: | ---------------: |
| Registered |                                 1–10 |              5 % |
| Silver     |                                11–21 |              6 % |
| Gold       |                                22–35 |              7 % |
| Platinum   |                                36–75 |              8 % |
| Diamond    |                               76–150 |              9 % |
| Strategic  |                            151 o más |   10 % negociado |

La base es la membresía efectivamente cobrada. La comisión dura hasta 12 meses por cliente; una pausa detiene pagos y tres meses sin pagar eliminan la elegibilidad permanentemente. Cada comisión se retiene 7 días. El retiro mínimo es US$100; solicitud, aprobación y registro del pago requieren personas distintas. Los payouts externos aún no están conectados.

Las demás categorías (ventas, implementación, consultoría, tecnología, inversión, Marketplace, Academy, AI y Enterprise) son acuerdos por proyecto, sin porcentaje estándar aprobado. El anterior reparto general 80/20 y los rangos sugeridos por categoría quedan supersedidos: no usarlos para cotizar ni para pagar comisiones recurrentes.

## Control financiero vigente y límites

- El objetivo de KYNOVA es conservar el 80 % de la cuota. Es una meta, no un margen neto medido.
- No se crea una bolsa fija del 20 % ni para costos operativos ni para Partners. Se registran por separado el ingreso cobrado, la comisión Partner, las tarifas de pago y los costos de IA, infraestructura, soporte, impuestos, reembolsos y contracargos.
- La tabla siguiente muestra solo la cuota y el monto equivalente al objetivo de 80 %. No demuestra que ese monto quede como ganancia: falta medir el costo real de servicio y definir formalmente si el objetivo se mide antes o después de la comisión de Partners.

| Cuota mensual | 80 % objetivo KYNOVA | Partner por cliente/mes (5–10 %) |
| ------------: | -------------------: | -------------------------------: |
|        US$249 |            US$199.20 |                US$12.45–US$24.90 |
|        US$599 |            US$479.20 |                US$29.95–US$59.90 |
|      US$1,500 |          US$1,200.00 |               US$75.00–US$150.00 |

La comisión se mueve según el nivel que el Partner alcance por cantidad de clientes activos que pagan; Strategic es negociado y no se asigna automáticamente.

## MakaPay y tarjetas

MakaPay es una posible integración cripto, pero no está conectada a KYNOVA. La tarifa pública revisada anuncia 1 % + US$0.10 por transacción y los primeros 30 pagos gratis; hay que confirmar vigencia, país, comercio y condiciones en el panel antes de presupuestarla. La integración de checkout cripto no demuestra cobros automáticos mensuales. Visa es una red de tarjetas; falta confirmar un procesador de tarjetas compatible y su contrato por separado.

Para la conversación con Tomás, la propuesta es explorar: API y webhooks de MakaPay/MakaWallet/MakaChain; sandbox; liquidación; tarifas; reembolsos; pagos de comisiones de Partners y requisitos para mostrar MakaPay junto a Visa. Ninguna de esas conexiones se presenta como ya operativa.

Referencias de proveedor: [API de MakaPay](https://makapay.io/es/integrations/api/), [productos](https://makapay.io/es/products/), [precios](https://makapay.io/es/pricing/) y [documentación técnica](https://docs.makapay.io/).
