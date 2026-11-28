`default_nettype none

// Lo que un diseño de alumno puede traer y que no es un solo dominio con flanco ascendente:
// clock derivado, contador ripple, negedge, clock con compuerta, pulsador como clock y salida en Z.
// Además, un contador módulo 10 con enable (Yosys: $sdffce, reset sólo con enable).
// Algunos registros arrancan en valores distintos de 0 (atributo init de Yosys).
// Lo simulan Icarus (clk_tb.v) y sim.js con el mismo estímulo.
module clk_top (
    input  wire       clk, btn, en, oe,
    output wire [3:0] q_div, q_rip, q_neg, q_btn, q_gate, q_wrap, q_lat, q_lat2,
    output wire [3:0] bus
);
    // Divisor por 2 y un contador con esa salida como clock.
    reg div = 1'b0;
    always @(posedge clk) div <= ~div;
    reg [3:0] a = 4'd0;
    always @(posedge div) a <= a + 4'd1;

    // Ripple: cada bit es el clock (flanco descendente) del siguiente.
    reg r0 = 1'b0, r1 = 1'b0, r2 = 1'b0, r3 = 1'b0;
    always @(posedge clk) r0 <= ~r0;
    always @(negedge r0)  r1 <= ~r1;
    always @(negedge r1)  r2 <= ~r2;
    always @(negedge r2)  r3 <= ~r3;

    // Flanco descendente del clock principal: toma valores ya actualizados en el ascendente.
    reg [3:0] n = 4'd6;
    always @(negedge clk) n <= a + {r3, r2, r1, r0};

    // Pulsador como clock.
    reg [3:0] b = 4'd9;
    always @(posedge btn) b <= b + 4'd1;

    // Clock con compuerta.
    wire g = clk & en;
    reg [3:0] gc = 4'd0;
    always @(posedge g) gc <= gc + 4'd1;

    // Módulo 10 con enable: el reset a 0 sólo vale cuando en = 1.
    reg [3:0] w = 4'd0;
    always @(posedge clk) if (en) w <= (w == 4'd9) ? 4'd0 : w + 4'd1;

    // Latches (if sin else en un always @*): sigue a n con en = 1, mantiene con en = 0. El segundo
    // además vuelve a 0 con btn (Yosys: $adlatch o $dlatch con un mux).
    reg [3:0] lat = 4'd0, lat2 = 4'd5;
    always @* if (en) lat = n;
    always @* if (btn) lat2 = 4'd0; else if (en) lat2 = a;

    assign q_lat = lat, q_lat2 = lat2;
    assign q_wrap = w;
    assign q_div = a, q_rip = {r3, r2, r1, r0}, q_neg = n, q_btn = b, q_gate = gc;
    assign bus = oe ? n : 4'bzzzz;
endmodule
