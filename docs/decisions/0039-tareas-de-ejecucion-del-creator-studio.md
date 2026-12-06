# ADR-0039: El paquete aprobado se guarda por empresa y lo procesa NEX en segundo plano

| Campo              | Valor                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **Estado**         | Implementado y probado en proyecto desechable; Preview aún sin Worker desplegado, evals/activación de IA pendientes |
| **Fecha**          | 2026-11-27                                                                                                          |
| **Decisores**      | Jeffrey Hernandez                                                                                                   |
| **Etiquetas**      | datos · tenancy · api · ia                                                                                          |
| **Sustituye a**    | —                                                                                                                   |
| **Sustituido por** | —                                                                                                                   |

## Contexto

El plan guiado del Creator Studio (`/marketing/creator`) guardaba la aprobación solo en el navegador. El repositorio tiene una capa de IA con presupuesto persistente e idempotente (ADR-0036), pero no tiene cola, cron ni worker, ni una tabla para pedidos de ejecución, ni una fuente de investigación.

## Problema

¿Cómo registrar de forma durable, aislada por empresa e idempotente que alguien aprobó un paquete y permitir que pida los guiones a NEX sin automatizar todavía investigación, audio, video ni publicación?

## Criterios de decisión

- Aislamiento por empresa con RLS.
- Idempotencia que el cliente no pueda falsear.
- Ningún modelo ni gasto hasta que la persona apruebe **Aprobar paquete y ejecutar**, el prompt esté activo y el presupuesto de esa empresa autorice las llamadas.
- Mínima superficie nueva y estados honestos.

## Opciones consideradas

### Opción A: guardar la tarea en el navegador

- **Ventajas:** sin migración.
- **Inconvenientes:** no es durable, no es por empresa y no puede consumirla un servidor.
- **Coste y esfuerzo:** bajo, y no resuelve el problema.

### Opción B: reutilizar `public.tasks`

- **Ventajas:** ya existe.
- **Inconvenientes:** son tareas de seguimiento que las personas editan; no tiene contenido, clave de idempotencia ni estados de ejecución.
- **Coste y esfuerzo:** habría que cambiar su significado.

### Opción C: tabla propia con una función de alta

- **Ventajas:** idempotencia por `(empresa, hash del contenido)` calculado en la base; lectura por RLS; sin escritura directa.
- **Inconvenientes:** una migración más y, hasta que exista un consumidor, las tareas quedan bloqueadas.
- **Coste y esfuerzo:** una tabla, una función y una ruta.

## Decisión

Opción C conserva `public.creator_execution_tasks` y `public.request_creator_execution` (migración `20261128014853_creator_execution_tasks.sql`), usada desde `GET`/`POST /api/v1/creator/executions`. La aprobación requiere rol de escritura y crea una tarea idempotente. En Preview, el endpoint envía únicamente IDs a Cloudflare Queues; el Worker reclama la tarea con lease, lee el paquete aprobado, genera guiones secuencialmente por la ruta presupuestada y guarda salidas validadas en servidor. `20261129000200_creator_execution_queue.sql` añade lease/claim y funciones server-only. `20261130234742_creator_retry_blocked_tasks.sql` permite reintentar con aprobación expresa una misma tarea detenida por falta de configuración, sin duplicar la tarea ni reemplazar guiones existentes. Las migraciones y pruebas de aislamiento/lease/reintento se validaron en `kynova-spike-desechable`; no se aplicaron a producción. La API rechaza una aprobación durable antes de insertar si no están listos prompt activo/evaluado, binding AI y activación del tenant. No incluye investigación, voz, video, miniaturas ni publicación.

## Consecuencias

- **Positivas:** el pedido sobrevive al navegador (una vez aplicada la migración) y no se duplica.
- **Positivas:** el guion aprobado queda guardado y vuelve a mostrarse desde la tarea; el mismo video no se genera ni sobrescribe dos veces.
- **Negativas:** el Worker aún debe desplegarse para enlazar productor/consumidor en Preview. El prompt debe pasar evals y activarse, con presupuesto asignado por empresa. Al editar y volver a aprobar se crea otra tarea; existe un tope de 50 en espera por empresa.
- **Riesgos y mitigaciones:** mensajes con solo IDs; la base conserva el paquete y tenant, RLS limita la lectura de personas, y el claim/lease es server-only. Aprobación autenticada con permiso de escritura; budget idempotente limita llamadas duplicadas. Los fallos persistentes terminan en DLQ y marcan la tarea como fallida.

## Impacto en el framework

- **Reglas no negociables (`AGENTS.md` §7) afectadas:** tenancy (tabla nueva con RLS) y datos (acceso solo por `lib/db/`).
- **RULES afectadas:** ninguna.
- **Skills afectados:** `kyn-data`, `kyn-ai`.
- **Módulos afectados:** marketing.

## Plan de implementación

1. Migración, contrato, acceso a datos, ruta y pantalla (implementado).
2. Migraciones y pruebas SQL de aislamiento, permisos y lease (aplicadas/probadas en transacción con rollback en `kynova-spike-desechable`; sin tareas fixture persistentes).
3. Evals en verde, proveedor/modelo definido, presupuesto aprobado y activación por empresa antes de permitir una llamada real.
4. Consumidor de Cloudflare Queue en Worker envolvente de OpenNext (implementado en código); las colas y migraciones de Preview ya están preparadas. Desplegar el Worker solo a Preview y verificar que los bindings de productor/consumidor queden activos.

## Plan de reversión

Antes de aplicar: borrar el código. Después: eliminar la función y la tabla (se pierden los pedidos guardados).

## Verificación

- Pruebas SQL de aislamiento, permisos y claim/lease: pasaron en `kynova-spike-desechable` con rollback. No se aplicó ninguna migración a producción.
- Revisión de Supabase Security Advisor: detecta el RPC `request_creator_execution` como `SECURITY DEFINER` ejecutable por `authenticated`; es intencional porque valida sesión y permiso de escritura dentro de la función. `save_creator_script` solo es ejecutable por `service_role`. El advisor también informó hallazgos preexistentes fuera de esta tabla.

## Revisión

Desplegar el Worker a Preview y confirmar los bindings; mantener el consumer sin generación real hasta completar evals, proveedor, presupuesto y activación explícita de una empresa de prueba.

## Referencias

- ADR-0036 (presupuesto de IA), `docs/modules/creator-guiado.md`.
