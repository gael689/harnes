# Harnes

Un agente principal, **Jarvis**, que reparte trabajo entre varias sesiones de Claude Code. Una sola ventana en tu Mac, en lugar de una terminal por proyecto.

*English: a local macOS app where one main agent delegates work to many Claude Code sessions across your projects. See [English](#english).*

![Pestaña Cambios de una sesión](docs/cambios.png)

## Qué hace

- **Delega:** «en mi-tienda revisá por qué falla el login». Jarvis abre la sesión en ese proyecto, le pasa la tarea y te trae la respuesta.
- **Las sesiones hablan entre ellas** y pueden abrir otras. Ves todos los mensajes en vivo.
- **Navegación rápida:** ⌘0 Jarvis, ⌘1 a ⌘9 sesiones, ⌘K nueva o retomar una anterior.
- **Cambios:** qué tocó cada sesión desde que arrancó, aunque ya haya hecho commit.
- **Permisos con botones:** aprobás, rechazás o contestás preguntas desde la ventana.
- **Voz local:** tocás el micrófono, hablás y enviás. Transcribe [whisper.cpp](https://github.com/ggml-org/whisper.cpp) en tu Mac.
- **Adjuntos:** pegar, arrastrar o elegir archivos.
- **Avisos** cuando una sesión termina, falla o te necesita, aunque la ventana esté cerrada.

## Requisitos

- macOS (probado solo en Apple Silicon), Node 22 o más nuevo y pnpm
- [Claude Code](https://code.claude.com/docs) 2.1.327 o más nuevo, instalado y con sesión iniciada
- Edge, Chrome, Brave o Chromium
- Opcional: Homebrew para la voz y [SwiftBar](https://github.com/swiftbar/SwiftBar) para el menú de la barra

## Instalar

```sh
git clone https://github.com/gael689/harnes.git && cd harnes
pnpm install --no-optional
cp config.example.json config.json   # tu nombre y la carpeta de tus proyectos
bin/instalar                         # app en el Dock, Spotlight y comando jarvis
bin/voz                              # opcional: dictado local, baja unos 550 MB
jarvis
```

Para probar sin instalar nada en la Mac: `pnpm start` y abrí http://localhost:4747.

Si `claude` no está en `~/.local/bin/claude`, indicá la ruta con `HARNES_CLAUDE`. Los proyectos son las carpetas dentro de `carpeta`; si las tenés en categorías numeradas (`1-trabajo/`, `2-personal/`), también las entiende.

## Uso

| | |
|---|---|
| Abrir | Dock, ⌘+espacio «Jarvis», `jarvis`, o ⌃⌥J con SwiftBar |
| Cerrar la ventana | ⌘W. Las sesiones siguen trabajando |
| Apagar todo | `jarvis parar` |
| Grabar | Micrófono, ⌘J o mantener espacio con el cuadro vacío. Esc cancela |
| Ver el log | `jarvis log` |

## Seguridad

Jarvis ejecuta agentes que pueden modificar archivos y correr comandos en tu Mac. Leé esto antes de usarlo.

- Escucha solo en `127.0.0.1` y rechaza pedidos de otros sitios. No tiene contraseña: no lo expongas a la red.
- Las sesiones nuevas arrancan en el [modo automático](https://code.claude.com/docs/en/permission-modes.md) de Claude Code: editan sin preguntar y Claude Code revisa el resto. Podés cambiarlo abajo a la izquierda.
- Lo que Claude Code frena queda frenado hasta que lo habilitás vos. Un agente no puede aprobar por otro ni abrir una sesión con más permisos que los suyos.
- Antes de trabajar en una carpeta nueva te pregunta si confiás en ella.
- `data/` guarda estado, adjuntos y copias del código para comparar cambios. No se sube a git.
- Dos sesiones que editan la misma carpeta se pueden pisar.

## Tu cuenta de Claude

Harnes usa el Claude Code que ya tenés instalado, con tu propia cuenta. No pide, guarda ni comparte credenciales, y cada sesión consume de tu plan. Para usar una clave de API, poné `"usarApiKey": true` en `config.json` y definí `ANTHROPIC_API_KEY`.

Si querés ofrecerlo como producto a terceros, leé primero las [condiciones de Anthropic](https://code.claude.com/docs/en/legal-and-compliance.md): no permiten ofrecer el login de claude.ai en productos de otros sin aprobación.

## Cómo está hecho

Node sin compilación ni framework. `src/hub.js` coordina sesiones y mensajes, `src/session.js` maneja una sesión con el Agent SDK, `src/prompts.js` tiene las instrucciones de los agentes, `src/changes.js` compara el código, `src/voice.js` transcribe y `public/` es la pantalla. Pruebas: `pnpm test`.

Se aceptan issues y pull requests.

## English

Harnes runs one main agent, Jarvis, that opens Claude Code sessions in your projects, hands them tasks and reports back. Sessions can message each other and open new ones. You get permission buttons, a per-session diff view, attachments, local speech-to-text and macOS notifications. The interface is in Spanish for now; the agents reply in the language you write in. Translations are welcome.

Requires macOS, Node 22+, pnpm and a signed-in Claude Code 2.1.327+. Install with the commands above; set `"idioma": "en"` in `config.json` for English dictation. It listens on localhost only and has no password, so don't expose it to a network. New sessions start in Claude Code's auto mode. It uses your own Claude Code install and account.

## Licencia

[MIT](LICENSE), creado por [Gael González](https://www.gaelgonzalez.com.ar). El nombre y el logo de Gael González no están incluidos en la licencia: si publicás tu versión, cambiá `public/icon.svg`, `bin/icono.png` y `bin/isotipo.png`. La fuente Geist tiene su propia licencia en `public/fuente/`. Proyecto independiente, sin relación con Anthropic.
