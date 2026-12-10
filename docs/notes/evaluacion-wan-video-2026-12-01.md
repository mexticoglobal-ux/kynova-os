# Evaluación de Wan para producción de video en KYNOVA

**Fecha de revisión:** 2026-12-01  
**Estado:** recomendación para piloto; no conectado ni aprobado para gasto real.

## Conclusión ejecutiva

Wan 2.2 merece entrar en la lista de motores de video de KYNOVA. NEX puede preparar el brief, dividirlo en escenas, redactar prompts, solicitar aprobación, iniciar generaciones y presentar borradores. Wan generaría los clips visuales; no sustituye la edición, voz, subtítulos, música, miniaturas ni publicación.

Para el primer piloto recomendamos **API administrada de Alibaba Cloud Model Studio**, con cuenta de desarrollo, límite de presupuesto estricto y aprobación humana antes de cada generación. Es la vía más corta para comprobar calidad y latencia sin instalar ni operar GPU. No se debe ofrecer como generación gratuita: las tarifas vigentes consultadas para Wan 2.2 en Singapur no muestran cuota gratuita para los modelos de generación de video indicados abajo. No se debe llamar al proveedor desde la app hasta añadir reserva de presupuesto, límites y activación por empresa dentro del AI Gateway.

La ejecución propia de los pesos se conserva como alternativa para evaluar después de medir volumen. Aunque el código/pesos sean abiertos, la GPU, almacenamiento, operación, colas y mantenimiento siguen teniendo costo. El repositorio oficial indica que el modelo TI2V-5B admite 720p a 24 fps y puede ejecutarse en tarjetas de consumo de alta gama; los modelos 14B tienen requisitos mucho mayores.

## Comparación

| Criterio            | API administrada (Alibaba Model Studio)                                   | Pesos abiertos alojados por KYNOVA                                                                 |
| ------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Primera prueba      | Más rápida: endpoint asíncrono, API key y almacenamiento de resultado     | Más lenta: desplegar GPU, pesos, runtime, cola, almacenamiento y monitoreo                         |
| Costo               | Pago por segundos de video generado; fácil de estimar por tarea           | Sin tarifa del modelo, pero se paga GPU/servidor, incluso durante capacidad ociosa según modalidad |
| Escala              | Sin operar GPU; límites/cuotas del proveedor                              | Control de concurrencia y disponibilidad a cargo de KYNOVA                                         |
| Privacidad          | Los medios se envían a Alibaba; requiere aviso y revisar retención/región | Mayor control de infraestructura, pero KYNOVA asume seguridad, acceso y borrado                    |
| Integración con NEX | API asíncrona: iniciar, guardar ID, consultar resultado, recuperar MP4    | Servicio interno de inferencia; misma cola NEX, diferente adaptador de ejecución                   |
| Riesgo principal    | Gasto por reintentos y envío de contenido de clientes al proveedor        | Costo fijo/operativo, esperas y complejidad GPU                                                    |
| Recomendación       | **Piloto inicial con gasto acotado**                                      | Medir cuando haya volumen real y comparar costo total por clip exitoso                             |

## Precio de referencia consultado

La tabla oficial para Singapur publica `wan2.2-i2v-flash` a **US$0,015/s en 480p** y **US$0,036/s en 720p**. Con cobro por segundos de video generado, un clip de 8 segundos equivale aproximadamente a **US$0,12** o **US$0,288**, respectivamente; tres generaciones exitosas del mismo clip serían hasta **US$0,36** o **US$0,864**. No incluye edición, voz, almacenamiento ni otros servicios. La tarifa puede cambiar; consultar el precio en consola antes de activar.

El modelo `wan2.2-t2v-plus` figura a US$0,02/s en 480p y US$0,10/s en 1080p; no se presupone un precio 720p porque la tabla consultada no lo lista. La generación por API es asíncrona y requiere que endpoint, modelo y clave correspondan a la misma región.

## Flujo propuesto en KYNOVA

1. El cliente describe objetivo, audiencia, formato y duración; NEX pregunta solo lo que falte.
2. NEX crea un brief y un storyboard breve con escenas, texto en pantalla y dirección visual.
3. El cliente revisa el costo máximo estimado, proveedor, uso de imágenes/audio y número de variantes; aprueba ese trabajo.
4. La cola genera clips de vista previa. Un estado persistente por empresa permite pausar, reintentar con idempotencia y mostrar avance.
5. NEX monta voz, subtítulos, música, cortes y formato mediante herramientas separadas; no atribuye esas funciones a Wan 2.2.
6. NEX presenta vista previa y miniatura; el cliente aprueba o solicita cambios. Publicar o gastar fuera del límite exige aprobación explícita.

## Guardas necesarias antes de conectar

- Adaptador de video detrás del AI Gateway; nunca llamar Alibaba desde el navegador.
- Presupuesto y número máximo de generaciones por empresa antes de enviar la primera tarea.
- Sin reintentos automáticos que puedan volver a cobrar; deduplicar por tarea/escena y mostrar el costo acumulado.
- Cerrar por defecto ante cuota insuficiente, API key ausente, resultado incierto o falta de aprobación.
- No incluir nombres, rostros, voces ni material privado en pruebas con demos públicas. Para la API, informar al cliente qué archivos salen de KYNOVA, región, retención y borrado.
- Guardar archivos en almacenamiento de la empresa con URLs temporales; no registrar prompts ni medios en logs.
- Revisar licencia del código y de cada checkpoint/modelo antes de uso comercial; confirmar además los términos del servicio administrado y derechos sobre material de entrada/salida.
- Evaluar artefactos visuales, consistencia entre escenas, texto defectuoso, derechos y costo por clip aceptado; solo entonces ofrecerlo en paquetes.

## Encaje con el estado de KYNOVA

El Creator actual produce guiones de texto únicamente cuando se habilite su flujo; su documentación indica que voz, video, miniaturas, edición y publicación no existen aún. La bandeja de WhatsApp/NEX tampoco tiene envío conectado. Wan debe integrarse como una capacidad nueva de medios, no presentarse como una función que NEX ya realiza.

## Fuentes primarias consultadas

- [Repositorio oficial Wan 2.2](https://github.com/Wan-Video/Wan2.2): capacidades, pesos, resolución y guía de ejecución.
- [Tarifas oficiales de Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/model-pricing): región, precio y cuota de los modelos Wan.
- [Guía oficial de API de video](https://www.alibabacloud.com/help/en/model-studio/text-to-video-guide): solicitud asíncrona y requisitos de región/modelo/clave.
- [Referencia oficial Wan 2.2 Image-to-Video Flash](https://www.alibabacloud.com/help/en/model-studio/wan2-2-i2v-flash): capacidad y tarifa por resolución.
