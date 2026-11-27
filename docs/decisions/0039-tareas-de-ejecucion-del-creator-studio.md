# ADR-0039: La aprobación de un paquete de canal se guarda como tarea durable por empresa, sin ejecutarla todavía

| Campo | Valor |
|-------|-------|
| **Estado** | Propuesto |
| **Fecha** | 2026-11-27 |
| **Decisores** | Jeffrey Hernandez |
| **Etiquetas** | datos · tenancy · api · ia |
| **Sustituye a** | — |
| **Sustituido por** | — |

## Contexto
El plan guiado del Creator Studio (`/marketing/creator`) guardaba la aprobación solo en el navegador. El repositorio tiene una capa de IA con presupuesto persistente e idempotente (ADR-0036), pero no tiene cola, cron ni worker, ni una tabla para pedidos de ejecución, ni una fuente de investigación.

## Problema
¿Cómo registrar de forma durable, aislada por empresa e idempotente que alguien aprobó un paquete y pidió ejecutarlo, sin ejecutar ni gastar nada?

## Criterios de decisión
- Aislamiento por empresa con RLS.
- Idempotencia que el cliente no pueda falsear.
- Ningún gasto ni llamada a un modelo.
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
Opción C: `public.creator_execution_tasks` y `public.request_creator_execution` (migración `20261129000100_creator_execution_tasks.sql`), usada con el cliente de la persona desde `lib/db/creator-executions.ts` y expuesta en `GET`/`POST /api/v1/creator/executions`. Toda tarea nace `blocked` con motivo `no_worker`. Ninguna ruta llama a un modelo: `lib/ai/creator.ts` queda preparado y sin conectar.

## Consecuencias
- **Positivas:** el pedido sobrevive al navegador (una vez aplicada la migración) y no se duplica.
- **Negativas:** nada se ejecuta. Al editar y volver a aprobar se crea otra tarea; las anteriores no se cancelan solas (hay un tope de 50 en espera por empresa).
- **Riesgos y mitigaciones:** la función puede llamarse directamente por un miembro con cualquier objeto: un consumidor debe validar el contenido otra vez. El servidor no puede comprobar la revisión hecha en pantalla: la aprobación es el envío autenticado de alguien con permiso de escritura.

## Impacto en el framework
- **Reglas no negociables (`AGENTS.md` §7) afectadas:** tenancy (tabla nueva con RLS) y datos (acceso solo por `lib/db/`).
- **RULES afectadas:** ninguna.
- **Skills afectados:** `kyn-data`, `kyn-ai`.
- **Módulos afectados:** marketing.

## Plan de implementación
1. Migración, contrato, acceso a datos, ruta y pantalla (hecho, sin aplicar ni probar la migración).
2. Pruebas de aislamiento en SQL, tipos y revisión de seguridad; aplicar en desarrollo con aprobación.
3. Consumidor: reclamo con plazo, resultado y fallo (solo servidor), con su propia decisión sobre cola o cron.
4. Evals del prompt, presupuesto aprobado y activación.

## Plan de reversión
Antes de aplicar: borrar el código. Después: eliminar la función y la tabla (se pierden los pedidos guardados).

## Verificación
- Pruebas SQL de aislamiento: una empresa no ve ni crea tareas de otra; el mismo contenido devuelve la misma tarea; nadie escribe la tabla directamente.

## Revisión
Antes de aplicar la migración y antes de construir el consumidor.

## Referencias
- ADR-0036 (presupuesto de IA), `docs/modules/creator-guiado.md`.
