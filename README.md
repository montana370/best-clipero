# 🌍 Videos Culturales automáticos (para TikTok)

Página web de **un solo archivo** (`index.html`) que genera sola un video vertical sobre cualquier país:
lugares históricos y turísticos, patrimonio UNESCO, gastronomía, bailes, festividades y música,
**con voz que narra cada lugar, música al estilo tradicional del país y efectos de sonido**.

## Cómo se usa
1. Abre `index.html` en Chrome o Edge (recomendado) o Safari.
2. Escribe un país (o varios separados por coma: `México, Japón, Albania`).
3. Marca qué mostrar: 🏛️ lugares, 🍽️ comida típica, 🎉 tradiciones y/o ⚖️ realidad del país. Escribe cuántas escenas quieres (de 3 a 80) y elige ritmo, voz, música, resolución (720p, 1080p, 2K o 4K), fps y formato.
4. Pulsa **🎬 Crear video**. Se descarga solo al terminar.
5. Copia el texto con hashtags que genera la página y publica en TikTok.

## Qué lleva cada video
- Intro con la bandera y el nombre del país animado letra por letra.
- Cada lugar: acercamiento lento con efecto de enfoque, nombre que aparece palabra por palabra,
  descripción que aparece al ritmo de la voz. Pantalla limpia, sin barras ni logos encima.
- Voz narradora en español:
  - **Voz humana** con tu clave API: **ElevenLabs** (la más natural; tiene plan gratis) u **OpenAI** (narrador con estilo: documental, entusiasta, tranquilo o noticiero).
    La clave se envía solo a ese servicio, directamente desde tu navegador. Si falla, el video sigue con la voz gratis.
    Cada frase generada se guarda en tu navegador y se reutiliza sin gastar créditos (intro, cierre, escenas repetidas).
  - **🧬 Tu voz clonada, gratis y sin API**: programa para tu PC en la carpeta `voz-local` (Chatterbox Multilingual, licencia MIT).
    Grabas 10-30 s de tu voz y narra los videos con ella. Ver `voz-local/LEEME.md`. Solo con tu voz o con permiso del dueño.
  - **🎙️ Grabarla tú**: la página te muestra el texto de cada escena, lo grabas con el micrófono y lo sincroniza.
  - **Gratis** (Piper TTS en tu navegador; la primera vez descarga ~60 MB): ahora frase por frase con pausas naturales y ecualización cálida.
- **Comida típica**: platos, postres, bebidas, pan, quesos, repostería y comida callejera del país.
- **Tradiciones**: festividades, celebraciones, bailes, música, instrumentos, vestimenta, artesanía, rituales, costumbres y juegos tradicionales.
- Música compuesta en 19 estilos: tradicional del país (automático), cinemático épico, piano emotivo, lo-fi relajante, acústico alegre, tropical, aventura viajera, latino, andino, flamenco, árabe, India, japonés, Asia oriental, gamelan, africano, folk europeo, country e isleño. También grabaciones reales de Wikimedia Commons o tu propia canción.
- **Realidad del país** (opcional): gobierno actual (forma de gobierno, jefe de Estado y de Gobierno, capital), guerras y conflictos históricos,
  delincuencia, narcotráfico, mafias y grupos armados, corrupción y pobreza (resúmenes de Wikipedia en español), y tarjetas de
  👍 lo bueno / 👎 lo malo con datos comparados con el promedio mundial (desarrollo humano, esperanza de vida, desigualdad, desempleo, patrimonio).
- Sonido ambiente opcional: pájaros y naturaleza, olas del mar, viento suave o lluvia suave.
  La música baja sola cuando habla la voz.
- Efectos: whoosh en cada transición, brillo al aparecer cada nombre, golpe y subida en la intro.
- Cierre: "¿Cuál te gustó más?" + "Sígueme para descubrir más países".

## 🎬 Modo YouTube: videos largos de casos reales (10+ minutos)
Pestaña **YouTube** en la parte de arriba:
1. Escribe el país y elige el tema: 🔪 crímenes y casos policiales, 🕵️ misterios y casos sin resolver, 💰 corrupción, escándalos y el sistema, o 🏴 crimen organizado.
2. **Buscar casos reales** (de Wikidata y Wikipedia) o **🎲 Elige tú el caso**. Marca uno para un video a fondo o varios para una recopilación.
3. Elige duración (5 a 30 min) y resolución 16:9 (720p a 4K) y pulsa **Crear video largo**. Chrome/Edge te piden dónde guardarlo y lo escriben directo al disco.
4. Recibes: video MP4 con intro, capítulos, fotos del caso con movimiento, narración, subtítulos y música de misterio;
   miniatura 1280×720; subtítulos .srt; títulos sugeridos; descripción con capítulos (marcas de tiempo), fuentes y licencia; y etiquetas.

El guion se arma con el texto de los artículos de Wikipedia en español (licencia CC BY-SA 4.0: la descripción incluye los enlaces y la licencia).
Si el caso no alcanza la duración, se añaden casos relacionados del mismo país como capítulos extra.
Con ElevenLabs/OpenAI un video de 10 minutos usa unos 9 000 caracteres de tu cuenta.

## 🎥 Clips de video y 🖼️ miniaturas
- **Clips de video**: además de fotos, las escenas pueden llevar video. Marca "Usar videos reales cuando existan" (clips de Wikimedia Commons)
  y/o sube tus propios clips (se colocan en las escenas en orden; en el modo YouTube se intercalan con las fotos).
- **Estudio de miniaturas** en cada resultado: 4 diseños (impacto, centro, abajo, marco), texto editable, tamaño YouTube 1280×720,
  portada TikTok 1080×1920 o cuadrada; puedes pausar el video en cualquier momento y usar ese fotograma. Descarga en PNG.

## 💬 Subtítulos
Apartado **Subtítulos** (para YouTube y, opcionalmente, TikTok) con **20 estilos**: clásico, contorno, amarillo de película,
karaoke, TikTok palabra por palabra, neón, caja de color, degradado, minimalista, cine en cursiva, máquina de escribir,
sombra 3D, burbuja de diálogo, marcador, meme, retro 80s, vidrio, noticiero, rebote y contorno de color.
Colores de texto y resaltado, tamaño, mayúsculas y posición: abajo, centro, arriba o **donde quieras**
(toca o arrastra sobre la vista previa, que tiene la forma de tu video, o usa los controles horizontal/vertical).

## ✏️ Videos animados de motivación (pestaña **Animados** o archivo `animados.html`)
Personajes originales dibujados a mano cuentan historias de superación:
- **12 personajes**: Leo (gorra), Sofía (pelo largo), Mateo (sudadera), Valentina (coleta), Camila (vestido), Laura (ejecutiva),
  Ricardo (jefe), Diego (atleta), Don Julio (abuelo), Doña Rosa (abuela), Tomás (niño) y Lucía (niña); con nombre, tono de piel,
  color de ropa y voz propios. Peinados, faldas, vestidos, sacos, lentes, barba, bigote, pestañas…
- **Movimiento**: pies plantados en el suelo con rodillas que se doblan solas (cinemática inversa), pasos que levantan un pie a la vez, 16 poses (habla, escucha, señala, piensa, celebra, saluda, brazos cruzados, llora, enojado, corre…), respiración,
  caminar con rodillas, saltos con aplastamiento, gestos que siguen la voz, asentir, parpadeo, mirada hacia quien habla,
  boca sincronizada y transiciones suaves con rebote.
- **Historias con 1 a 5 personajes**: diálogos incluidos para 2 y 3 personajes (entrenador y atleta, abuelo y nieto, amigas, mamá e hija,
  maestra y alumnos, emprendedor y sus amigos…); quien habla da un paso al frente y muestra su nombre; los demás reaccionan.
  Con IA (Claude/OpenAI) o tu propio guion («Nombre: texto») puedes usar hasta 5 personajes.
- **24 lugares completos** que cambian durante la historia: calle, ciudad de noche, calle con lluvia, parque, playa, sala, cocina,
  salón de clases, oficina, gimnasio, bosque, montaña, cafetería, escenario, dormitorio, biblioteca, terraza al atardecer, estación de tren,
  aeropuerto, campo, cancha de fútbol, ring de boxeo, calle de pueblo y paisaje nevado; con autos, pájaros, gaviotas, trenes, aviones,
  nieve, relojes y plantas animados, y viñeta para dar profundidad.
- **Guiones automáticos** en 9 nichos y 5 estructuras virales, con un banco de contenido ampliado, ganchos generados con plantillas y
  **memoria**: el navegador recuerda lo que ya salió y no lo repite (si un nicho se agota, toma material nuevo de nichos relacionados).
  Con IA, se le pide evitar los temas de tus videos anteriores. Opcional: tu propio guion.
- **Voces por personaje**: gratis (con tono más agudo/infantil/grave), o voces de ElevenLabs/OpenAI distintas por género asignadas solas.
- Vertical u horizontal hasta 4K, de 40 s a ~7 min, varios videos de una vez; video, texto con hashtags, guion, .srt y miniaturas.

### 🎞️ Animados en estilo de cine con Lemo-Opuscar (Claude Code)
Además de la página, puedes pedirle a Claude Code un video animado hecho en código con uno de los
99 estilos de [Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar) (acuarela, anime 80s, caricatura
clásica, ukiyo-e con olas, isla low-poly…). Ideal para historias del mar y el océano.
1. Abre esta carpeta en Claude Code y acepta instalar el plugin `lemo-opuscar` (ya viene activado en `.claude/settings.json`).
   A mano: `/plugin marketplace add lemomo-ai/lemo-opuscar` y `/plugin install lemo-opuscar@lemolab`.
2. Pide, por ejemplo: «hazme un video animado vertical de 45 s, estilo acuarela, de una tortuga que cruza el océano, con voz en español».
3. Necesita Node 20+, Python 3.11+ y ffmpeg en tu PC; la primera vez descarga sus dependencias (unos minutos).
   El video queda en `videos-lemo/<nombre>/`.

## ✝️ Iglesia · mensajes bíblicos (pestaña **Iglesia** o `index.html?modo=iglesia`)
- **Versículos 100 % reales**: se descargan al momento de la **Biblia Reina-Valera 1909** (dominio público, api.getbible.net) y se muestran y narran tal cual.
  La página nunca escribe ni cambia un versículo; si una cita no existe, avisa y no hace el video. Solo opcional: «ortografía actual» (la «á» suelta de 1909 → «a»).
- **6 tipos de video que enganchan**: versículo del día + reflexión, «si ves esto, es para ti», 3 promesas de Dios para…, oración guiada,
  reto bíblico (¿en qué libro está? con cuenta regresiva y respuesta) e historias bíblicas narradas con el texto real
  (32 pasajes: Salmo 23, Padre Nuestro, David y Goliat, Daniel, Jonás, el mar Rojo, Enoc, Lucifer, el diluvio, Apocalipsis…).
- **14 temas** (ansiedad, miedo, fuerza, tristeza, familia, provisión, amor de Dios, perdón, propósito, fe, gratitud, sanidad, soledad, protección),
  cada uno con 8 citas comprobadas; también puedes escribir tu propia cita (`Salmos 91:1-4`).
- Texto palabra por palabra al ritmo de la voz, cita y versión en pantalla, 12 fondos animados (amanecer, cielo con rayos, vela, mar, desierto, cruz,
  templo, noche estrellada, campo de trigo, fuego, tormenta, luz dorada), música de adoración o sacro épico, serie «Día N», tu @usuario, memoria para no repetir.
- **Duración a elegir**: corto, 1, 2, 3, 5 o 10 minutos. Para alargar se agregan más versículos reales del tema (cada uno con su reflexión u oración),
  más promesas, más rondas del reto, o se sigue leyendo el pasaje de la historia (versículos y capítulos siguientes). Los de 3+ minutos se guardan directo en tu disco.
- **Imágenes con movimiento**: pinturas bíblicas clásicas donde aparecen David, Moisés, Jesús, Daniel, Jonás, Sansón, Elías… (Wikidata → Wikimedia Commons),
  fotos de paisajes de Tierra Santa (mar de Galilea, río Jordán, desiertos, montes) y videos reales de cielos, nubes, mar, ríos, lagos, cascadas y montañas,
  con acercamiento y paneo lento y fundidos. También puedes subir tus propias imágenes o videos. Los créditos de los archivos salen al final para la descripción.
- Reflexiones y oraciones originales incorporadas, o escritas por IA (Claude/OpenAI) a partir del versículo real (la IA nunca escribe versículos).

### 🎬 Títulos virales para películas bíblicas
Primero pregunta **¿En qué idioma quieres el resultado? / What language do you want the result in?** y luego genera 15 títulos con el formato
`TEMA | Película completa | Subtítulo de 6 a 12 palabras 4K`, sin emojis. Incorporado en español, inglés y portugués (31 temas bíblicos y apócrifos:
Enoc, los Nefilim, los Vigilantes, Judit, Tobías, los Macabeos…); cualquier otro idioma con IA. No repite títulos ya entregados.

## Calidad
| Resolución | Tamaño | Uso |
|---|---|---|
| 720p | 720×1280 | rápido, archivos pequeños |
| 1080p | 1080×1920 | lo máximo que muestra TikTok |
| 2K | 1440×2560 | YouTube Shorts, Reels, archivo |
| 4K | 2160×3840 | máxima calidad (tarda más) |

En Chrome/Edge el video se genera cuadro a cuadro (WebCodecs → MP4 H.264), sin saltos y sin depender de la velocidad del equipo.
Si el navegador no lo permite, se graba en tiempo real.

## Fuentes
Fotos: Wikimedia Commons · Biblia: Reina-Valera 1909 (dominio público, api.getbible.net) · Datos: Wikidata y Wikipedia en español · Voz: Piper TTS (vits-web) · MP4: mp4-muxer (MIT).
