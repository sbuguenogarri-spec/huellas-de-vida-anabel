# Huellas de Vida · Podología Anabel

Aplicación estática HTML, CSS, JavaScript y JSON. Se prueba directamente con la extensión **Live Server / Go Live** de VS Code; el frontend no requiere Node.js, npm ni compilación.

## Abrir con Go Live

1. Abre en VS Code la carpeta `Proyecto_Anabel`.
2. En el Explorador, abre `config.json`.
3. En Supabase → **Project Settings → API Keys**, copia la **Publishable key** (o la clave pública `anon`) y reemplaza el texto `PEGA_AQUI_LA_PUBLISHABLE_KEY_DE_SUPABASE` de `supabaseAnonKey`.
4. Guarda `config.json`. Ese archivo está excluido de Git.
5. Abre `index.html` y pulsa **Go Live** en la barra inferior de VS Code.
6. Inicia sesión con el usuario creado en Supabase Auth.

Si no aparece Go Live, instala la extensión **Live Server** (Ritwick Dey), vuelve a abrir `index.html` y elige **Open with Live Server**. Mantén VS Code y el navegador con conexión a Internet para Supabase y la fuente tipográfica.

La clave debe ser la Publishable/anon, nunca `service_role`. Aunque la clave pública se usa en el navegador, RLS en Supabase es lo que protege los datos. No publiques `config.json` ni datos clínicos.

## Datos y seguridad

- `config.example.json`: plantilla de configuración sin credenciales.
- `config.json`: configuración local ignorada por Git.
- `supabase/schema.sql`: tablas, RLS y bucket privado ya ejecutados en el proyecto.
- `supabase/quick-patient-migration.sql`: permitir pacientes nuevos sin fecha de nacimiento.
- `supabase/push-notifications.sql`: tablas y permisos para suscripciones push.
- `supabase/push-reminder-preferences-migration.sql`: almacena los horarios elegidos y registra por separado cada aviso.
- `supabase/push-reminder-schedule-time-migration.sql`: permite un nuevo aviso si se cambia su hora después de haberlo recibido.
- `supabase/functions/send-appointment-reminders/`: envío de recordatorios desde Supabase.
- `src/app.js`: interacción, autenticación y operaciones de datos.
- `src/styles.css`: estilos responsive.

Para permitir agendar antes de conocer la fecha de nacimiento, ejecuta una vez el SQL de `supabase/quick-patient-migration.sql` desde **Supabase → SQL Editor**. Las fichas, citas, sesiones, fotos y gastos se guardan en Supabase. Prueba primero los flujos y los permisos con registros ficticios.

Al guardar una atención como realizada, puedes agendar la próxima hora para el mismo paciente. La fecha se sugiere para un mes después y puedes modificarla antes de guardar.

## Activar notificaciones push

En el recuadro de notificaciones puedes elegir una hora para el aviso de la mañana y otra para el de la noche (hora de Santiago); después de cambiar una hora, pulsa **Guardar horarios**. Si ya recibiste el aviso y cambias su hora, se enviará de nuevo una vez cuando llegue el nuevo horario. El primero muestra las horas de hoy; el segundo, las de mañana. Solo se envían si hay citas agendadas para esa fecha. El cron revisa cada minuto y recupera avisos retrasados hasta cuatro minutos. A diferencia de una notificación local, pueden llegar con la aplicación cerrada. En iPhone/iPad se requiere iOS/iPadOS 16.4 o posterior y que la app esté agregada a la pantalla de inicio.

1. Genera un par de claves VAPID con `npx web-push generate-vapid-keys`. No publiques la clave privada.
2. Ejecuta `supabase/push-notifications.sql` en **Supabase → SQL Editor**.
3. Ejecuta `supabase/push-reminder-preferences-migration.sql` para guardar los horarios elegidos y permitir dos avisos en una misma fecha.
4. Ejecuta `supabase/push-reminder-schedule-time-migration.sql` para que cambiar un horario permita recibir el aviso en la nueva hora, incluso si ya llegó ese día.
5. Genera un secreto aleatorio para el cron (por ejemplo, `openssl rand -hex 32`) y guarda las claves VAPID y ese secreto en Supabase Functions:
   `supabase secrets set --project-ref ifelpxlnlvrbshuovohc VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:tu-correo@dominio.cl CRON_SECRET=...`
6. Despliega la función con Supabase CLI:
   `supabase functions deploy send-appointment-reminders --remote=ifelpxlnlvrbshuovohc --no-verify-jwt`
7. `supabase_vault` debe aparecer instalado. En SQL Editor ejecuta `select vault.create_secret('PEGA_EL_CRON_SECRET', 'push-reminder-cron-secret');`, reemplazando el texto de ejemplo por el mismo valor de `CRON_SECRET`. Luego ejecuta `supabase/push-reminder-cron.sql`; este habilita `pg_cron` y `pg_net` si hacen falta y revisa los horarios cada minuto.
8. Agrega `VAPID_PUBLIC_KEY` como secreto del repositorio GitHub y también al `config.json` local junto a `supabaseUrl` y `supabaseAnonKey`. El workflow lo incluye en el despliegue público; solo la clave pública se expone en el frontend.
9. Publica la página, abre la app instalada en el celular, inicia sesión y pulsa **Activar notificaciones push**. Acepta el permiso del sistema.

Si ya estaba instalada antes de publicar el manifiesto nuevo, vuelve a agregar la app a la pantalla de inicio antes de activar el push. No uses la clave privada VAPID ni `service_role` en `config.json` o GitHub Pages.

## Publicar con GitHub Pages

El workflow `.github/workflows/deploy-pages.yml` publica el sitio estático al hacer push a `main`. Configura el secreto `SUPABASE_PUBLISHABLE_KEY` en los ajustes del repositorio antes del primer despliegue. El workflow genera `config.json` solo dentro del artefacto publicado; no lo agrega al repositorio.
