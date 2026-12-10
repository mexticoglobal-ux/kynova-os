# Claude Code — Sprint de billing y pasarelas KYNOVA

**Objetivo:** avanzar billing real de KYNOVA con el menor retrabajo posible. Empieza leyendo el estado del repositorio; no asumas que lo declarado ya está conectado.

## Estado inicial conocido

- El catálogo de precios vigente es **Starter US$249, Professional US$599 y Business US$1,500 al mes**. No restaures los precios antiguos.
- Billing todavía está descrito como simulado en `lib/contracts/platform/billing-center.ts` y `lib/contracts/platform/billing-catalog.ts`.
- Existe `docs/decisions/0041-makapay-checkouts-y-confirmacion-de-suscripciones.md` y hay código experimental en `lib/integrations/makapay/`. Verifica archivos, pruebas y estado real antes de reutilizarlo.
- `FUTURE_PAYMENTS` enumera proveedores futuros; esa lista no significa que estén conectados.
- El worktree llega con muchos cambios ajenos sin commit. Son trabajo del usuario y de otras sesiones.

## Trabajo

1. Antes de editar, revisa `git status --short`, las instrucciones de `AGENTS.md`, ADR-0019 de Partners, ADR-0037 de paquetes/suscripciones, ADR-0041 de MakaPay, el ledger y las pruebas de billing, Partners y pagos. Resume qué funciona en código, qué solo es diseño y qué ya toca un proveedor.
2. Diseña y, donde sea seguro con la evidencia disponible, implementa una capa de checkout y webhooks por proveedor que pase por el ledger de KOE/Billing. No dupliques suscripciones ni el cálculo de comisiones.
3. Evalúa adaptadores para:
   - **MakaPay:** cripto y enlace de pago/webhook según su documentación y ADR-0041. No afirmes cargos recurrentes automáticos si no están documentados.
   - **PayPal:** Orders y/o Subscriptions; validar webhooks y anotar cualquier requisito de elegibilidad/onboarding de la cuenta de comercio.
   - **Tarjetas en Costa Rica/LATAM:** comprobar opciones oficiales documentadas, empezando por **Tilopay** para Costa Rica y **dLocal** para alcance regional. No inventes tarifas ni disponibilidad comercial; si falta contrato, cuenta o credencial, deja el adaptador deshabilitado y entrega los requisitos exactos.
4. Mantén separados: (a) suscripciones que compran KYNOVA y las comisiones de sus partners, y (b) los cobros/referidos que cada empresa cliente gestione con sus propios clientes. No mezcles ingresos, liquidaciones, beneficiarios ni atribución.
5. Conserva sin cambios las reglas aprobadas de Partners: tiers 5%, 6%, 7%, 8%, 9%, y 10% Strategic negociado según clientes activos referidos; solo cliente activo y pagado; máximo 12 meses; si deja de pagar se pausa, y si vuelve después de más de 3 meses se pierde la comisión; liberar pago al partner tras 7 días de seguridad contra reversos/reclamos. No cambies umbrales ni porcentajes aquí.
6. El ledger debe permitir conciliar importe bruto, moneda, comisión de pasarela, neto liquidado, reembolsos, contracargos, estado, tenant, plan y evento fuente. Los webhooks deben verificar firma sobre cuerpo crudo, ser idempotentes y no confiar en tenant, importe o éxito que provengan solo del navegador.

## Límites obligatorios

- Hay muchos cambios locales sin commit: **no uses reset, checkout, clean, revert, formateo masivo ni reemplazo de archivos completos**. No stages ni commits.
- Código, migraciones nuevas como borrador local y pruebas locales únicamente. No apliques migraciones en Supabase remoto, no uses credenciales, no llames APIs reales, no crees cuentas de proveedor, no cobres, no cambies secretos y no despliegues.
- No declares “conectado/listo para cobrar” si faltan alta de comercio, contrato, credenciales, webhook real o prueba de conciliación.
- Mantén interfaces y textos de usuario en español cuando toques la experiencia.

## Entrega

Trabaja directamente en este repositorio con cambios mínimos y enfocados. Ejecuta solo verificaciones locales relevantes (pruebas de billing/integración y TypeScript/lint si están disponibles). Al final reporta: archivos tocados, pruebas ejecutadas con resultado, qué proveedor queda habilitado/deshabilitado y por qué, y la lista exacta de pasos de alta/credenciales que faltan para cobros reales. Si un detalle depende de documentación oficial o contrato que no está disponible, detente en ese límite y documenta la incertidumbre.
