# <img src="public/favicon.svg" alt="" width="32" height="32"> Floe

UPduino v3.1 (iCE40UP5K) simulada en el navegador.

https://alheir.github.io/floe/ (la rama `dev`, en https://alheir.github.io/floe/dev/)

Se abre la carpeta del proyecto, se elige el top y corre el mismo Verilog que va a la placa:
`SB_HFOSC`, `SB_LFOSC`, `SB_PLL40_CORE`/`SB_PLL40_PAD` (la frecuencia sale de DIVR/DIVF/DIVQ),
`SB_GB`, `SB_IO` (entrada con pull-up, salida y tres estados) y `SB_RGBA_DRV`, con los pines del
`.pcf`. Los pines de entrada se aprietan con el mouse; el LED RGB y los pines de salida se
encienden, y una salida en alta impedancia se ve punteada. El puente OSC (R16), que une el oscilador
de 12 MHz con el pin 20, se abre y se cierra con un clic, y viene abierto como en la placa.

Partes que se conectan a pines de la placa: terminal UART, teclado 4×4, display de 7 segmentos
multiplexado, display serie (registro de desplazamiento + latch), LEDs y llaves o pulsadores. El
cableado se guarda en un `upduino.json` en la carpeta del top.

Placa portadora: el `upduino.json` puede describir una placa que va abajo de la UPduino. Las
cadenas de 74HC595 (`sr595`) y 74HC165 (`sr165`) tienen un `id`, y las demás partes se cablean a
sus bits en lugar de a un pin: `"out.q[12]"` es la salida 12 de la cadena `out`, y `"in.d[7]"`, la
entrada 7 de la cadena `in`. `"clockPin": "35"` dice que el oscilador de la placa llega a ese pin.
Ejemplo en `test/chain/`.

Resistencias externas: clic derecho en un pin de entrada pone un pull-up o un pull-down externo
(`"pulls": {"2": "down"}` en `upduino.json`). Con pull-down el pin es un pulsador a 3V3.

Analizador lógico: graba ciclo a ciclo los puertos y las señales internas que se elijan (el estado
de una FSM aparece con el nombre de su `localparam`), con zoom, cursor y exportación a VCD para
Surfer o GTKWave. «Tiempo real (1×)» frena la simulación a la velocidad de la placa.

«Sintetizar para el chip» hace lo mismo que `apio build`: Yosys `synth_ice40`, nextpnr-ice40 e
icepack. Muestra los recursos (LUT, FF, LC, BRAM, IO), la fmax de cada clock y el camino crítico, y
deja bajar el `.bin` para grabarlo con `iceprog`. La primera vez baja la base de datos del UP5K
(23 MB).

La interfaz está en inglés y en español (selector arriba a la derecha).

Todo corre local: Yosys y nextpnr en WebAssembly (YoWASP), en un Web Worker, y el netlist se
compila a JavaScript y se simula ciclo a ciclo. Hace falta un navegador con WebAssembly `exnref` (Chrome, Edge o
Firefox actuales).

## Código

- `src/synth.js`: Yosys → netlist JSON.
- `src/chip.js`: síntesis real para el UP5K (Yosys, nextpnr, icepack).
- `src/analyzer.js`: VCD y dibujo del analizador lógico.
- `scripts/chipdb.mjs`: deja sólo la base del UP5K para el navegador (el paquete trae la de todos
  los iCE40, ~230 MB). Corre antes de `dev`, `build` y `test`.
- `src/sim.js`: netlist → simulador por ciclos.
- `src/project.js`: qué archivos se sintetizan (carpeta del top, `fuentes.f` y los módulos
  instanciados que estén en el resto del árbol).
- `src/board.js`: la placa como datos.
- `src/parts.js`: las partes, sin DOM.
- `src/i18n.js`: textos en inglés en el código y su traducción al español.

```
npm install
npm run dev
npm test
```

`test/clocks` compara contra Icarus Verilog (tiene que estar en el PATH). `test/e2e.mjs` abre
los diseños de `test/` en Chromium headless.

## Límites

- Un paso es un período del clock principal (un oscilador, un PLL o un puerto; un puerto se toma a
  12 MHz, el oscilador de la placa en el pin 20). Los demás clocks (derivados, con compuerta, un pulsador, un contador ripple) se disparan por flanco dentro del
  paso; un segundo oscilador independiente no se simula. El reset asíncrono se toma en el flanco
  de su clock. Los latches (un `if` sin `else` en un `always @*`) se simulan, y se avisa en la consola
  con el archivo y la línea.
- Señales de hasta 32 bits. x se lee como 0.
- Puertos `inout` y `SB_IO` como entrada y salida a la vez, no.
- El analizador toma una muestra por ciclo del clock principal: ese clock no se puede grabar.
- Los pines y el LED se muestrean cada 64 ciclos (las partes, en cada ciclo).

## Licencia

MIT.
