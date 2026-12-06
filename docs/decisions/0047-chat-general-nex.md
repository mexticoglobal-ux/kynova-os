# ADR-0047: Chat general de NEX

- Estado: Propuesto para piloto de Preview
- Fecha: 2026-12-06

## Decisión

Conectar el chat general autenticado de NEX a `POST /api/v1/nex/chat` y al ejecutor controlado existente. El endpoint valida usuario, empresa y rol; solo acepta historial de texto limitado. No da al modelo perfil de negocio, registros de clientes ni herramientas.

Para el piloto usa un único tenant seleccionado por `NEX_AI_CHAT_TENANT`, el binding de Cloudflare Workers AI detrás del AI Gateway y el modelo registrado `gw-fast-1`. Cada petición debe reservar presupuesto del tenant primero; solo hay un intento, sin fallback. El modo demo anónimo no llama al proveedor y sigue etiquetado como demostración.

El prompt permanece inactivo hasta superar sus evaluaciones. Sin prompt activo, switch del tenant, binding o presupuesto, la ruta falla cerrada y no genera texto de sustitución.

## Consecuencias y límites

- Un mensaje no autoriza operaciones; el chat no tiene herramientas. Cualquier automatización requiere una capacidad separada y permisos propios.
- No se ha probado proveedor real, presupuesto en Supabase remoto ni despliegue de Preview.
- La respuesta no usa streaming todavía; el piloto entrega la respuesta completa después de que termine la llamada.
- No se activa ningún tenant ni se cambia la configuración remota en este cambio.
