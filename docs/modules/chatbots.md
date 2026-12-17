# Chatbots y asistentes para clientes

| Estado              | Área                             |
| ------------------- | -------------------------------- |
| Propuesto; ADR-0042 | NEX · AI Studio · Communications |

## Objetivo

Permitir que una empresa pida, configure, pruebe y publique asistentes de atención coordinados por NEX en los canales que tenga conectados.

## Reutilizar lo existente

- NEX es el coordinador y mantiene contexto del tenant.
- Communications aporta la conversación y la bandeja de atención.
- Integrations define los canales y sus permisos. `webChat` y `whatsapp` están declarados en `lib/contracts/platform/integrations.ts`, pero el manifiesto no significa que el canal esté conectado.
- `lib/ai/` y AI Gateway controlan proveedores y gasto.
- WhatsApp Nova es un piloto de canal entrante; aún no es un constructor de bots ni tiene envío de respuesta listo.

## Primera versión propuesta

El administrador define propósito, tono, conocimiento aprobado, preguntas frecuentes, mensaje cuando no sabe y cuándo derivar a una persona. Puede simular conversaciones antes de publicar. El primer canal a construir sería un widget web de prueba; WhatsApp se agrega cuando entrada y salida estén comprobadas.

Los bots informan y captan datos mínimos con aviso del cliente. No realizan acciones externas, cobros o cambios de cuenta sin autorización. Todas las configuraciones y conversaciones pertenecen a un tenant y tienen controles de acceso, retención y borrado.

## Disponibilidad actual

La bandeja de conversaciones y algunos borradores de NEX están implementados. No se verificó constructor configurable, widget publicable ni respuesta automática conectada. Véase la decisión y fases en `docs/decisions/0042-chatbots-para-clientes.md`.
