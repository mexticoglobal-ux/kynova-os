# ADR-0042: chatbots y asistentes de cliente coordinados por NEX

- **Estado:** Propuesto
- **Fecha:** 2026-12-02
- **Área:** NEX · AI Studio · Communications · Integrations
- **Reemplaza:** ninguno

## Contexto

Los clientes de KYNOVA necesitan poder pedir chatbots como proyectos: asistentes para responder preguntas frecuentes, captar prospectos, orientar clientes y derivar casos a una persona. Los canales pueden incluir el sitio web del cliente y WhatsApp Business, entre otros. El agente debe conocer el negocio y poder administrarse desde KYNOVA; no debe convertirse en un bot aislado con datos o permisos distintos.

Ya hay piezas reutilizables: NEX como coordinador, el hub de comunicaciones y bandeja omnicanal, el manifiesto de integraciones (`webChat` y `whatsapp`), la capa común de IA con presupuesto y guardas, y el webhook de entrada de WhatsApp. No se ha verificado un constructor de bots publicable para clientes, un widget web desplegable ni un envío saliente real de WhatsApp.

## Decisión propuesta

1. Tratar cada chatbot como una **configuración publicable de NEX por tenant y propósito**, no como un producto de IA independiente. NEX coordina; las integraciones reciben y entregan mensajes; KOE/Backend Core gobiernan permisos, presupuesto y acciones.
2. La primera versión cubrirá: nombre y objetivo, tono, conocimiento aprobado por el tenant, preguntas frecuentes, canal habilitado, captura mínima de prospectos, transferencia a una persona, vista previa de conversación y registro de cambios/publicaciones.
3. El primer canal de publicación será **widget de chat web**; WhatsApp se habilitará después de completar la conexión real del número, el webhook, el envío saliente y sus reglas de ventana/plantillas. El manifiesto de `webChat` es hoy un contrato, no prueba de que exista un widget conectado.
4. La primera versión informará y propondrá. No hará cobros, cambios de cuenta, promesas comerciales, envío de mensajes externos ni otras acciones con efectos sin autorización explícita y una regla aprobada por el tenant. Siempre ofrecerá derivación a una persona.
5. El bot responderá solo con conocimiento aprobado y datos permitidos para el usuario/tenant. Si no tiene evidencia suficiente, lo dirá y derivará; no inventará políticas, precios ni disponibilidad.
6. Toda llamada a modelo pasará por `lib/ai/`, AI Gateway y el presupuesto persistente del tenant. Antes de publicar se requieren evaluación del prompt, límites de uso, consentimiento/aviso de IA y retención configurada.
7. Mantener separados los planes comerciales de KYNOVA, los proyectos de implementación personalizados y el programa de referidos de clientes. Los precios actuales de suscripción no determinan por sí mismos el costo del chatbot ni el consumo incluido: se define por plan antes de vender o activar.

## Alcance de la primera entrega

- Crear y editar un borrador de configuración de bot.
- Probarlo en un entorno de vista previa con conversaciones sintéticas.
- Revisar conocimiento, límites, mensaje de fallback y opción de hablar con una persona.
- Publicar/despublicar por canal con una aprobación de administrador del tenant.
- Mostrar estado del canal, uso/costo y conversaciones derivadas.
- Mantener un bot apagado si falta integración, presupuesto, evaluación o aprobación.

Quedan fuera de la primera entrega: constructor visual de flujos arbitrarios, entrenamiento de modelos propios, autonomía para ejecutar acciones empresariales, soporte multimodal y promesa de atención en todos los canales.

## Datos y seguridad requeridos antes de implementar

- Esquema por tenant con claves compuestas y RLS; no aceptar tenant ni permisos desde el navegador sin validación del servidor.
- Conocimiento con fuente, aprobador, versión y estado; el bot solo consulta versiones aprobadas.
- Aislar configuración, documentos, historial, métricas y límites de cada cliente.
- Secretos de proveedores solo en Secrets Manager; tokens de canales cifrados y nunca incluidos en prompts o logs.
- Retención y borrado de conversaciones; datos mínimos de prospectos y aviso de privacidad del cliente.
- Rate limiting, defensa frente a prompt injection, escalamiento humano y auditoría de publicaciones.
- Separar la identidad pública del bot de la de NEX; decir que es un asistente automatizado cuando corresponda.

## Fases sugeridas

1. Terminar el piloto WhatsApp de Nova como canal de entrada y respuesta aprobada.
2. Construir y probar el widget web con el mismo contrato de conversación y bandeja.
3. Añadir el configurador de bots y su vista previa; publicar primero en el sitio de prueba de KYNOVA.
4. Medir calidad, derivaciones, latencia y costo; después ofrecerlo a tenants piloto y asociar capacidades/límites a los planes.

## Criterios de aceptación

- Un administrador crea, prueba, apaga y publica la configuración del bot para su tenant.
- Dos tenants no pueden leer ni alterar configuración, conocimiento, conversaciones o uso del otro.
- El bot responde desde conocimiento aprobado, reconoce falta de evidencia y permite derivación humana.
- Sin aprobación/canal/modelo/presupuesto listo, no se envían mensajes ni se realizan llamadas facturables.
- Cada publicación y acción externa queda auditada y es reversible.
- La experiencia distingue claramente demo, vista previa y canal publicado.

## Consecuencias y pendientes

- La idea se incorpora a la línea de producto, pero este ADR no autoriza aún migraciones, despliegues ni activación de IA.
- Antes del primer cambio de datos/API se necesita aprobar el diseño de tenant, permisos, publicación y retención; después se implementan pruebas de aislamiento y evaluaciones.
- No anunciar “chatbot listo” hasta que exista widget/adapter publicado y una conversación real verificada.
- El piloto WhatsApp actual de Nova es la primera integración/caso de prueba, no el constructor reutilizable para clientes.
